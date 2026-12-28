import Seller from "../models/seller.js";
import Warehouse from "../models/warehouse.js";
import Category from "../models/category.js";
import { distanceMeters } from "../utils/geoUtils.js";
import {
  DELIVERY_PRICING_MODE,
  HANDLING_FEE_STRATEGY,
  MINIMUM_ORDER_VALUE,
  isWalletRedemptionReducesPayableEnabled,
  isServerSideCouponEngineEnabled,
} from "../constants/finance.js";
import { getOrCreateFinanceSettings } from "./finance/financeSettingsService.js";
import {
  calculateCheckoutShipping,
  isLocalDelivery,
  FLAT_PAN_INDIA_SHIPPING_FEE,
} from "./shippingRateService.js";
import {
  assertOrderServiceable,
  getDeliveryControlSettings,
  resolveZoneForAddress,
} from "./deliveryControlService.js";
import {
  calculateHandlingFee,
  generateOrderPaymentBreakdown,
  hydrateOrderItems,
} from "./finance/pricingService.js";
import { computeOrderDiscount } from "./finance/couponService.js";

function normalizeLocation(location = null) {
  const lat = Number(location?.lat);
  const lng = Number(location?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  return { lat, lng };
}

export function groupHydratedItemsBySeller(hydratedItems = []) {
  const grouped = new Map();
  for (const item of hydratedItems) {
    const sellerId = String(item?.sellerId || item?.warehouseId || "");
    if (!sellerId) {
      const err = new Error("Unable to resolve seller for one or more checkout items");
      err.statusCode = 400;
      throw err;
    }
    if (!grouped.has(sellerId)) {
      grouped.set(sellerId, []);
    }
    grouped.get(sellerId).push(item);
  }
  return grouped;
}

async function computeDistanceKmForSeller({ sellerId, addressLocation, session = null }) {
  const normalizedLocation = normalizeLocation(addressLocation);
  if (!normalizedLocation) return 0;

  let query = Seller.findById(sellerId).select("location serviceRadius shopName").lean();
  if (session) query.session(session);
  let seller = await query;
  
  if (!seller) {
    let whQuery = Warehouse.findById(sellerId).select("location").lean();
    if (session) whQuery.session(session);
    seller = await whQuery;
  }
  
  if (!seller) {
    const err = new Error("Seller or Warehouse not found");
    err.statusCode = 404;
    throw err;
  }
  const coords = seller?.location?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return 0;

  const [sellerLng, sellerLat] = coords;
  const distanceInMeters = distanceMeters(
    normalizedLocation.lat,
    normalizedLocation.lng,
    Number(sellerLat),
    Number(sellerLng),
  );
  const distanceKm = Number((distanceInMeters / 1000).toFixed(3));
  return distanceKm;
}

function sumField(rows, field) {
  return Number(
    rows.reduce((sum, row) => sum + Number(row?.[field] || 0), 0).toFixed(2),
  );
}

function round2(value) {
  return Number((Number(value || 0)).toFixed(2));
}

function buildAggregateBreakdown(sellerBreakdowns = [], shippingResult = null, zoneInfo = null) {
  const productSubtotal = sumField(sellerBreakdowns, "productSubtotal");
  const minimumOrderValue = Number(
    zoneInfo?.minimumOrderValue ?? MINIMUM_ORDER_VALUE,
  );
  const aggregate = {
    currency: sellerBreakdowns[0]?.currency || "INR",
    productSubtotal,
    minimumOrderValue,
    minOrderRequirementMet: productSubtotal >= minimumOrderValue,
    remainingForMinOrder: Math.max(0, round2(minimumOrderValue - productSubtotal)),
    deliveryZone: zoneInfo?.zone || "pan_india",
    deliveryMode: zoneInfo?.deliveryMode || "shiprocket",
    deliveryFeeCharged: sumField(sellerBreakdowns, "deliveryFeeCharged"),
    handlingFeeCharged: sumField(sellerBreakdowns, "handlingFeeCharged"),
    tipTotal: sumField(sellerBreakdowns, "tipTotal"),
    discountTotal: sumField(sellerBreakdowns, "discountTotal"),
    taxTotal: sumField(sellerBreakdowns, "taxTotal"),
    grandTotal: sumField(sellerBreakdowns, "grandTotal"),
    // Audit Phase 4 (C-1): expose pre-wallet `grossTotal`, the per-checkout
    // `walletAmount` redeemed, and the post-wallet `payableAmount` so the
    // frontend can render the customer-payable line without doing client
    // math. `grandTotal` and `payableAmount` are identical when the flag
    // is on; when the flag is off `payableAmount === grossTotal === grandTotal`.
    grossTotal: sumField(sellerBreakdowns, "grossTotal"),
    walletAmount: sumField(sellerBreakdowns, "walletAmount"),
    payableAmount: sumField(sellerBreakdowns, "payableAmount"),
    sellerPayoutTotal: sumField(sellerBreakdowns, "sellerPayoutTotal"),
    adminProductCommissionTotal: sumField(sellerBreakdowns, "adminProductCommissionTotal"),
    riderPayoutBase: sumField(sellerBreakdowns, "riderPayoutBase"),
    riderPayoutDistance: sumField(sellerBreakdowns, "riderPayoutDistance"),
    riderPayoutBonus: sumField(sellerBreakdowns, "riderPayoutBonus"),
    riderTipAmount: sumField(sellerBreakdowns, "riderTipAmount"),
    riderPayoutTotal: sumField(sellerBreakdowns, "riderPayoutTotal"),
    platformLogisticsMargin: sumField(sellerBreakdowns, "platformLogisticsMargin"),
    platformTotalEarning: sumField(sellerBreakdowns, "platformTotalEarning"),
    codCollectedAmount: sumField(sellerBreakdowns, "codCollectedAmount"),
    codRemittedAmount: sumField(sellerBreakdowns, "codRemittedAmount"),
    codPendingAmount: sumField(sellerBreakdowns, "codPendingAmount"),
    distanceKmActual: sumField(sellerBreakdowns, "distanceKmActual"),
    distanceKmRounded: sumField(sellerBreakdowns, "distanceKmRounded"),
    ...(shippingResult
      ? {
          shippingChargeEstimated: shippingResult.shippingCharge,
          shippingRateSource: shippingResult.shippingRateSource,
          shippingCalculatedAt: shippingResult.calculatedAt,
          fulfillmentWarehouseId: shippingResult.fulfillmentWarehouse?.id,
          fulfillmentWarehouseName: shippingResult.fulfillmentWarehouse?.name,
          fulfillmentWarehouseCity: shippingResult.fulfillmentWarehouse?.city,
          fulfillmentWarehousePincode: shippingResult.fulfillmentWarehouse?.pincode,
          courierInfo: shippingResult.courierInfo || null,
          totalShippingWeight: shippingResult.totalWeight || null,
          isLocalDelivery: !!shippingResult.isLocalDelivery,
        }
      : {}),
    snapshots: {
      perSeller: sellerBreakdowns.map((row, index) => ({
        index,
        sellerId: row.sellerId,
        snapshots: row.snapshots || {},
      })),
    },
    lineItems: sellerBreakdowns.flatMap((row) =>
      (Array.isArray(row.lineItems) ? row.lineItems : []).map((lineItem) => ({
        ...lineItem,
        sellerId: row.sellerId,
      })),
    ),
  };
  return aggregate;
}

function allocateCheckoutTipToSellerBreakdowns(
  sellerBreakdownEntries = [],
  totalTipAmount = 0,
) {
  const normalizedTip = round2(totalTipAmount);
  if (!Number.isFinite(normalizedTip) || normalizedTip <= 0 || sellerBreakdownEntries.length === 0) {
    return;
  }

  const totalBase = sellerBreakdownEntries.reduce(
    (sum, entry) => sum + Number(entry?.breakdown?.grandTotal || 0),
    0,
  );

  let allocatedSoFar = 0;
  sellerBreakdownEntries.forEach((entry, index) => {
    const breakdown = entry?.breakdown;
    if (!breakdown) return;

    let allocatedTip = 0;
    if (index === sellerBreakdownEntries.length - 1) {
      allocatedTip = round2(normalizedTip - allocatedSoFar);
    } else if (totalBase > 0) {
      allocatedTip = round2(
        (Number(breakdown.grandTotal || 0) / totalBase) * normalizedTip,
      );
      allocatedSoFar = round2(allocatedSoFar + allocatedTip);
    }

    breakdown.tipTotal = round2(Number(breakdown.tipTotal || 0) + allocatedTip);
    breakdown.riderTipAmount = round2(
      Number(breakdown.riderTipAmount || 0) + allocatedTip,
    );
    breakdown.riderPayoutTotal = round2(
      Number(breakdown.riderPayoutTotal || 0) + allocatedTip,
    );
    breakdown.grandTotal = round2(Number(breakdown.grandTotal || 0) + allocatedTip);
  });
}

export function getHandlingFeeByPaymentMode(paymentMode = "COD") {
  const mode = String(paymentMode || "COD").trim().toUpperCase();
  const isCod = mode === "COD" || mode === "CASH";
  return isCod ? 15 : 9;
}

async function computeGlobalHandlingFeeForCheckout(
  hydratedItems = [],
  { session = null, paymentMode = "COD" } = {},
) {
  const headerIds = Array.from(
    new Set(hydratedItems.map((item) => String(item?.headerCategoryId || "")).filter(Boolean)),
  );
  let categoryHandlingFee = 0;
  let categoryUsed = null;

  if (headerIds.length > 0) {
    const categoryQuery = Category.find({ _id: { $in: headerIds } })
      .select("_id name handlingFees handlingFeeType handlingFeeValue")
      .lean();
    if (session) categoryQuery.session(session);
    const categories = await categoryQuery;
    const categoryById = new Map(categories.map((category) => [String(category._id), category]));

    const handling = calculateHandlingFee(hydratedItems, {
      handlingFeeStrategy: HANDLING_FEE_STRATEGY.HIGHEST_CATEGORY_FEE,
      categoryById,
    });
    categoryHandlingFee = Number(handling.handlingFeeCharged || 0);
    categoryUsed = handling.handlingCategoryUsed || null;
  }

  const paymentModeFee = getHandlingFeeByPaymentMode(paymentMode);
  // Platform rule: COD handling fee = ₹15, Online handling fee = ₹9 for all customers/cities.
  const handlingFeeCharged = categoryHandlingFee > 0 ? Math.max(categoryHandlingFee, paymentModeFee) : paymentModeFee;
  const isCod = paymentModeFee === 15;

  return {
    handlingFeeCharged,
    handlingCategoryUsed: categoryUsed || {
      categoryName: isCod ? "Cash on Delivery Handling Fee" : "Online Payment Handling Fee",
      handlingFeeType: "fixed",
      handlingFeeValue: handlingFeeCharged,
    },
  };
}

function applyGlobalHandlingFeeToSellerBreakdowns(
  sellerBreakdownEntries = [],
  globalHandling = { handlingFeeCharged: 0, handlingCategoryUsed: null },
) {
  const fee = Number(globalHandling?.handlingFeeCharged || 0);
  if (!Number.isFinite(fee) || fee <= 0 || sellerBreakdownEntries.length === 0) return;

  const usedHeaderId = String(globalHandling?.handlingCategoryUsed?.headerCategoryId || "");
  let chosenSellerId = null;
  if (usedHeaderId) {
    for (const entry of sellerBreakdownEntries) {
      const entryItems = Array.isArray(entry?.items) ? entry.items : [];
      if (entryItems.some((item) => String(item?.headerCategoryId || "") === usedHeaderId)) {
        chosenSellerId = entry.sellerId;
        break;
      }
    }
  }
  if (!chosenSellerId) {
    chosenSellerId = sellerBreakdownEntries[0]?.sellerId || null;
  }

  for (const entry of sellerBreakdownEntries) {
    const breakdown = entry?.breakdown;
    if (!breakdown) continue;

    const shouldCharge = chosenSellerId && entry.sellerId === chosenSellerId;
    const handlingFeeCharged = shouldCharge ? fee : 0;

    breakdown.handlingFeeCharged = handlingFeeCharged;
    breakdown.snapshots = breakdown.snapshots && typeof breakdown.snapshots === "object"
      ? breakdown.snapshots
      : {};
    breakdown.snapshots.handlingFeeStrategy = HANDLING_FEE_STRATEGY.HIGHEST_CATEGORY_FEE;
    breakdown.snapshots.handlingCategoryUsed = shouldCharge
      ? globalHandling.handlingCategoryUsed || {}
      : {};

    const productSubtotal = Number(breakdown.productSubtotal || 0);
    const deliveryFeeCharged = Number(breakdown.deliveryFeeCharged || 0);
    const discountTotal = Number(breakdown.discountTotal || 0);
    const taxTotal = Number(breakdown.taxTotal || 0);
    const riderPayoutTotal = Number(breakdown.riderPayoutTotal || 0);
    const adminProductCommissionTotal = Number(breakdown.adminProductCommissionTotal || 0);

    // Audit Phase 4 (C-1): handling-fee re-compute resets grandTotal to the
    // pre-tip, pre-wallet value. Wallet allocation is applied later (after
    // `allocateCheckoutTipToSellerBreakdowns`) by
    // `applyWalletAllocationToSellerBreakdowns` so it can clamp against the
    // full payable (gross + tip), matching the frontend's clamp.
    const grossTotal = round2(
      productSubtotal + deliveryFeeCharged + handlingFeeCharged - discountTotal + taxTotal,
    );

    breakdown.grossTotal = grossTotal;
    breakdown.grandTotal = grossTotal;
    breakdown.payableAmount = grossTotal;
    breakdown.walletAmount = 0;
    breakdown.platformLogisticsMargin = round2(
      deliveryFeeCharged + handlingFeeCharged - riderPayoutTotal,
    );
    breakdown.platformTotalEarning = round2(
      adminProductCommissionTotal + breakdown.platformLogisticsMargin,
    );
  }
}

// Audit Phase 5 (H-6): when the server-side coupon engine returns
// `freeDelivery: true`, zero out the customer-facing delivery fee on
// every seller breakdown. The rider keeps their full payout (the
// platform absorbs the campaign cost), so we only adjust
// `deliveryFeeCharged`, `grossTotal`, `grandTotal`, `payableAmount`,
// and `platformLogisticsMargin`. Runs AFTER handling-fee allocation
// (so `grossTotal` exists) and BEFORE tip/wallet allocation (so they
// allocate against the post-rebate grandTotal).
function applyFreeDeliveryToSellerBreakdowns(sellerBreakdownEntries = []) {
  for (const entry of sellerBreakdownEntries) {
    const breakdown = entry?.breakdown;
    if (!breakdown) continue;
    const oldDeliveryFee = round2(Number(breakdown.deliveryFeeCharged || 0));
    if (oldDeliveryFee <= 0) {
      breakdown.snapshots = breakdown.snapshots && typeof breakdown.snapshots === "object"
        ? breakdown.snapshots
        : {};
      breakdown.snapshots.freeDeliveryRebate = 0;
      continue;
    }
    breakdown.deliveryFeeCharged = 0;
    breakdown.grossTotal = round2(Number(breakdown.grossTotal || 0) - oldDeliveryFee);
    breakdown.grandTotal = round2(Number(breakdown.grandTotal || 0) - oldDeliveryFee);
    breakdown.payableAmount = breakdown.grandTotal;
    const handlingFeeCharged = Number(breakdown.handlingFeeCharged || 0);
    const riderPayoutTotal = Number(breakdown.riderPayoutTotal || 0);
    const adminProductCommissionTotal = Number(breakdown.adminProductCommissionTotal || 0);
    // Platform now collects only the handling fee against the rider
    // payout — typically a loss, which is the campaign cost we want to
    // attribute to the free-delivery coupon for finance reconciliation.
    breakdown.platformLogisticsMargin = round2(handlingFeeCharged - riderPayoutTotal);
    breakdown.platformTotalEarning = round2(
      adminProductCommissionTotal + breakdown.platformLogisticsMargin,
    );
    breakdown.snapshots = breakdown.snapshots && typeof breakdown.snapshots === "object"
      ? breakdown.snapshots
      : {};
    breakdown.snapshots.freeDeliveryRebate = oldDeliveryFee;
  }
}

// Audit Phase 4 (C-1): allocate the checkout-group-level walletAmount
// across sellers proportionately by their post-tip grandTotal, then
// subtract it from each seller's grandTotal. Runs AFTER tip allocation
// so the clamp ceiling matches the frontend's clamp.
//
// When the flag is off, this is a no-op — `breakdown.walletAmount` stays
// at 0 and `grandTotal` is the legacy pre-wallet amount.
function applyWalletAllocationToSellerBreakdowns(
  sellerBreakdownEntries = [],
  totalWalletAmount = 0,
) {
  if (!isWalletRedemptionReducesPayableEnabled()) return;

  const normalizedWallet = round2(totalWalletAmount);
  if (!Number.isFinite(normalizedWallet) || normalizedWallet <= 0 || sellerBreakdownEntries.length === 0) {
    return;
  }

  const totalBase = sellerBreakdownEntries.reduce(
    (sum, entry) => sum + Number(entry?.breakdown?.grandTotal || 0),
    0,
  );
  const cappedWallet = Math.min(normalizedWallet, round2(totalBase));
  if (cappedWallet <= 0) return;

  let allocatedSoFar = 0;
  sellerBreakdownEntries.forEach((entry, index) => {
    const breakdown = entry?.breakdown;
    if (!breakdown) return;

    const grandTotal = Number(breakdown.grandTotal || 0);
    let allocation;
    if (index === sellerBreakdownEntries.length - 1) {
      allocation = round2(cappedWallet - allocatedSoFar);
    } else if (totalBase > 0) {
      allocation = round2((grandTotal / totalBase) * cappedWallet);
      allocatedSoFar = round2(allocatedSoFar + allocation);
    } else {
      allocation = 0;
    }
    allocation = Math.max(0, Math.min(allocation, grandTotal));

    breakdown.walletAmount = round2(Number(breakdown.walletAmount || 0) + allocation);
    breakdown.grandTotal = round2(grandTotal - allocation);
    breakdown.payableAmount = breakdown.grandTotal;
  });
}

export async function buildCheckoutPricingSnapshot({
  orderItems = [],
  address = {},
  tipAmount = 0,
  discountTotal = 0,
  // Audit Phase 4 (C-1): checkout-group-level wallet redemption. Split
  // proportionately to each seller using the subtotal ratio (same rule
  // already used for discount distribution above). Passed through to
  // `generateOrderPaymentBreakdown` which subtracts it from grandTotal
  // when `WALLET_REDEMPTION_REDUCES_PAYABLE` is on. Defaults to 0 so the
  // preview path (which doesn't know walletAmount yet) and existing
  // callers are unaffected.
  walletAmount = 0,
  // Audit Phase 5 (C-2, H-6, H-7): when `SERVER_SIDE_COUPON_ENGINE` is
  // on and a coupon code/id is provided here, the discount is recomputed
  // server-side from the hydrated cart (the `discountTotal` argument is
  // IGNORED to prevent client tampering). `freeDelivery` coupons zero
  // out each seller's `deliveryFeeCharged`. The `couponSnapshot`
  // produced by `computeOrderDiscount` is returned alongside the
  // aggregate breakdown so the placement service can persist it on
  // every Order document for audit and per-user usage counting.
  couponCode = null,
  couponId = null,
  customerId = null,
  customerPincode = null,
  paymentMode = "COD",
  session = null,
}) {
  const hydratedItems = await hydrateOrderItems(orderItems, {
    session,
    enforceServerPricing: true,
  });
  if (!hydratedItems.length) {
    const err = new Error("Cannot checkout with empty cart");
    err.statusCode = 400;
    throw err;
  }

  // Audit Phase 5 (C-2): when the flag is ON, route discount through
  // the centralized engine. The client-supplied `discountTotal` is
  // discarded in favour of the server-computed amount so customers
  // cannot self-credit themselves a discount by editing the payload.
  // When the flag is OFF, the legacy client-trust path is preserved
  // bit-for-bit so rollback is an env flip.
  let effectiveDiscount = round2(discountTotal);
  let resolvedCouponSnapshot = null;
  let resolvedCoupon = null;
  let applyFreeDelivery = false;
  if (isServerSideCouponEngineEnabled() && (couponCode || couponId)) {
    const couponResult = await computeOrderDiscount({
      couponCode,
      couponId,
      customerId,
      hydratedItems,
      session,
    });
    if (couponResult) {
      effectiveDiscount = round2(couponResult.discountAmount);
      resolvedCouponSnapshot = couponResult.couponSnapshot;
      resolvedCoupon = couponResult.coupon;
      applyFreeDelivery = !!couponResult.freeDelivery;
    }
  }

  // Dynamic Shiprocket shipping calculation
  const financeSettings = await getOrCreateFinanceSettings({ session });
  const isShiprocketDynamic =
    financeSettings.deliveryPricingMode === DELIVERY_PRICING_MODE.SHIPROCKET_DYNAMIC;

  const rawPincode =
    customerPincode ||
    address?.pincode ||
    address?.postalCode ||
    (typeof address?.city === "string" ? address.city.match(/\b\d{6}\b/)?.[0] : null) ||
    (typeof address?.address === "string" ? address.address.match(/\b\d{6}\b/)?.[0] : null) ||
    (typeof address?.fullAddress === "string" ? address.fullAddress.match(/\b\d{6}\b/)?.[0] : null) ||
    (typeof address?.rawAddress === "string" ? address.rawAddress.match(/\b\d{6}\b/)?.[0] : null) ||
    "";
  const rawCity = address?.city || "";

  const deliveryControl = await getDeliveryControlSettings({ session });
  if (address && (rawPincode || rawCity || address.address || address.fullAddress)) {
    assertOrderServiceable(
      { ...address, pincode: rawPincode, city: rawCity },
      deliveryControl,
    );
  }
  const zoneInfo = await resolveZoneForAddress({
    address: { ...(address || {}), pincode: rawPincode, city: rawCity },
    deliveryControl,
    session,
  });

  let shippingResult = null;
  if (isShiprocketDynamic && rawPincode) {
    try {
      shippingResult = await calculateCheckoutShipping({
        items: hydratedItems,
        customerPincode: rawPincode,
        customerCity: rawCity,
        paymentMode,
        session,
      });
    } catch (shippingErr) {
      const localCheck = isLocalDelivery(null, rawPincode, rawCity);
      const panIndiaFee = localCheck.isLocal ? 0 : FLAT_PAN_INDIA_SHIPPING_FEE;
      shippingResult = {
        shippingCharge: panIndiaFee,
        shippingRateSource: localCheck.isLocal ? "local_free" : "shiprocket",
        isLocalDelivery: localCheck.isLocal,
        fulfillmentWarehouse: null,
        courierInfo: {
          name: localCheck.isLocal ? "Local Delivery" : "Standard Delivery (Pan India)",
          codCharges: 0,
          etdHours: 72,
          baseRate: panIndiaFee,
          bufferApplied: 0,
        },
        totalWeight: 1,
        calculatedAt: new Date(),
      };
    }
  }

  const itemsBySeller = groupHydratedItemsBySeller(hydratedItems);
  const sellerIds = Array.from(itemsBySeller.keys()).sort((a, b) => a.localeCompare(b));
  const sellerBreakdownEntries = [];

  const globalHandling = await computeGlobalHandlingFeeForCheckout(hydratedItems, {
    session,
    paymentMode,
  });
  const sellerSubtotals = new Map();
  let totalSubtotal = 0;
  for (const sellerId of sellerIds) {
    const items = itemsBySeller.get(sellerId) || [];
    const subtotal = items.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0);
    sellerSubtotals.set(sellerId, subtotal);
    totalSubtotal += subtotal;
  }

  for (const sellerId of sellerIds) {
    const sellerItems = itemsBySeller.get(sellerId) || [];
    
    let distanceKm = 0;
    let effectiveDeliverySettings = financeSettings;

    if (isShiprocketDynamic) {
      if (shippingResult) {
        effectiveDeliverySettings = {
          ...financeSettings,
          deliveryPricingMode: DELIVERY_PRICING_MODE.FIXED_PRICE,
          fixedDeliveryFee: shippingResult.shippingCharge,
        };
      } else {
        effectiveDeliverySettings = {
          ...financeSettings,
          deliveryPricingMode: DELIVERY_PRICING_MODE.FIXED_PRICE,
          fixedDeliveryFee: 0,
        };
      }
      distanceKm = 0;
    } else {
      distanceKm = await computeDistanceKmForSeller({
        sellerId,
        addressLocation: address?.location,
        session,
      });
    }

    // Distribute discount proportionally by seller subtotal
    const sellerRatio = totalSubtotal > 0 ? (sellerSubtotals.get(sellerId) || 0) / totalSubtotal : 1 / sellerIds.length;
    const sellerDiscount = round2(effectiveDiscount * sellerRatio);

    const breakdown = await generateOrderPaymentBreakdown({
      preHydratedItems: sellerItems,
      distanceKm,
      discountTotal: sellerDiscount,
      taxTotal: 0,
      deliverySettings: effectiveDeliverySettings,
      session,
    });

    if (shippingResult) {
      breakdown.shippingChargeEstimated = shippingResult.shippingCharge;
      breakdown.shippingRateSource = shippingResult.shippingRateSource;
      breakdown.shippingCalculatedAt = shippingResult.calculatedAt;
      breakdown.fulfillmentWarehouseId = shippingResult.fulfillmentWarehouse?.id;
      breakdown.fulfillmentWarehouseName = shippingResult.fulfillmentWarehouse?.name;
      breakdown.fulfillmentWarehouseCity = shippingResult.fulfillmentWarehouse?.city;
      breakdown.fulfillmentWarehousePincode = shippingResult.fulfillmentWarehouse?.pincode;
    }

    const isWarehouse = !!sellerItems[0]?.warehouseId && !sellerItems[0]?.sellerId;
    const actualSellerId = isWarehouse ? null : sellerId;
    const actualWarehouseId = isWarehouse ? sellerId : null;

    sellerBreakdownEntries.push({
      sellerId,
      actualSellerId,
      actualWarehouseId,
      isWarehouse,
      items: sellerItems,
      breakdown: {
        ...breakdown,
        sellerId,
      },
    });
  }

  applyGlobalHandlingFeeToSellerBreakdowns(sellerBreakdownEntries, globalHandling);
  // Audit Phase 5 (H-6): free-delivery rebate must run AFTER handling
  // (so `grossTotal` is final on the delivery axis) and BEFORE tip /
  // wallet allocation (so they clamp against the post-rebate grandTotal,
  // matching the frontend math).
  if (applyFreeDelivery) {
    applyFreeDeliveryToSellerBreakdowns(sellerBreakdownEntries);
  }
  allocateCheckoutTipToSellerBreakdowns(sellerBreakdownEntries, tipAmount);
  // Audit Phase 4 (C-1): subtract wallet redemption from each seller's
  // grandTotal proportionate to their share. No-op when the flag is off.
  applyWalletAllocationToSellerBreakdowns(sellerBreakdownEntries, walletAmount);

  // Final consistency pass: every breakdown should expose a `payableAmount`
  // that equals its `grandTotal`. The tip-allocation step does not touch
  // `payableAmount`, and the wallet-allocation step is a no-op when the
  // flag is off or walletAmount is 0 — so we normalise here so the field
  // is always reliable for consumers (frontend uses it for the
  // "Slide to Pay" line; admin dashboards use it for reconciliation).
  for (const entry of sellerBreakdownEntries) {
    const breakdown = entry?.breakdown;
    if (!breakdown) continue;
    breakdown.payableAmount = round2(Number(breakdown.grandTotal || 0));
  }

  const aggregateBreakdown = buildAggregateBreakdown(
    sellerBreakdownEntries.map((entry) => entry.breakdown),
    shippingResult,
    zoneInfo,
  );

  return {
    hydratedItems,
    sellerBreakdownEntries,
    aggregateBreakdown,
    sellerCount: sellerBreakdownEntries.length,
    itemCount: hydratedItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    // Audit Phase 5 (C-2 + H-6): `null` when the flag is off OR no
    // coupon was supplied. When present, callers persist this on every
    // Order document so per-user usage counts and audits replay
    // deterministically against the rule that was in effect.
    couponSnapshot: resolvedCouponSnapshot,
    coupon: resolvedCoupon,
    freeDeliveryApplied: applyFreeDelivery,
    shippingResult,
    shippingChargeEstimated: shippingResult?.shippingCharge,
    shippingRateSource: shippingResult?.shippingRateSource,
  };
}

export default {
  buildCheckoutPricingSnapshot,
  groupHydratedItemsBySeller,
};
