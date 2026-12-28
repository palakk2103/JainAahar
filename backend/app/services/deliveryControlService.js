import Setting from "../models/setting.js";
import Warehouse from "../models/warehouse.js";
import { distanceMeters } from "../utils/geoUtils.js";

export const DEFAULT_DELIVERY_CONTROL = {
  orderAcceptanceMode: "all_india",
  allowedCities: ["shivpuri", "karera"],
  allowedPincodePrefixes: ["473"],
  shiprocketMode: "city_wise",
  shivpuriRadiusKm: 7,
  shivpuriMinOrderValue: 149,
  panIndiaMinOrderValue: 499,
  shivpuriOwnDelivery: true,
  indoreNoRadiusLimit: true,
  cityDeliveryRules: [
    {
      city: "shivpuri",
      pincodePrefixes: ["473"],
      mode: "own_delivery",
    },
  ],
};

export function normalizeCityName(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\bcity\b/gi, "")
    .trim();
}

export function extractSixDigitPincode(raw) {
  if (!raw || typeof raw !== "string") return "";
  const match = raw.match(/\b(\d{6})\b/);
  return match ? match[1] : "";
}

export function resolveAddressPincode(address = {}, explicitPincode = "") {
  return (
    extractSixDigitPincode(String(explicitPincode || "")) ||
    extractSixDigitPincode(String(address?.pincode || "")) ||
    extractSixDigitPincode(String(address?.postalCode || "")) ||
    extractSixDigitPincode(String(address?.city || "")) ||
    extractSixDigitPincode(String(address?.address || "")) ||
    extractSixDigitPincode(String(address?.fullAddress || "")) ||
    extractSixDigitPincode(String(address?.rawAddress || "")) ||
    ""
  );
}

export function extractCoordsFromLocation(location = null) {
  if (!location) return null;
  if (Array.isArray(location.coordinates) && location.coordinates.length >= 2) {
    const lng = Number(location.coordinates[0]);
    const lat = Number(location.coordinates[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  if (location.lat != null && location.lng != null) {
    const lat = Number(location.lat);
    const lng = Number(location.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  if (location.latitude != null && location.longitude != null) {
    const lat = Number(location.latitude);
    const lng = Number(location.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  return null;
}

export function isShivpuriWarehouse(wh) {
  if (!wh) return false;
  const city = normalizeCityName(wh.city || "");
  const name = normalizeCityName(wh.warehouseName || wh.name || "");
  const pin = extractSixDigitPincode(String(wh.pincode || ""));
  return (
    city.includes("shivpuri") ||
    city.includes("karera") ||
    name.includes("shivpuri") ||
    pin.startsWith("473")
  );
}

export function isIndoreWarehouse(wh) {
  if (!wh) return false;
  const city = normalizeCityName(wh.city || "");
  const name = normalizeCityName(wh.warehouseName || wh.name || "");
  const pin = extractSixDigitPincode(String(wh.pincode || ""));
  return (
    city.includes("indore") ||
    name.includes("indore") ||
    pin.startsWith("452") ||
    pin.startsWith("453")
  );
}

export async function getActiveHubWarehouses({ session = null } = {}) {
  const query = Warehouse.find({ isActive: true, isVerified: true })
    .select("_id warehouseName name city pincode location serviceRadius")
    .lean();
  if (session) query.session(session);
  const warehouses = await query;

  return {
    shivpuriWarehouse: warehouses.find(isShivpuriWarehouse) || null,
    indoreWarehouse: warehouses.find(isIndoreWarehouse) || null,
    warehouses,
  };
}

export async function getDeliveryControlSettings({ session = null } = {}) {
  const query = Setting.findOne({
    $or: [{ tenantId: null }, { tenantId: { $exists: false } }],
  })
    .select("deliveryControl")
    .lean();

  if (session) query.session(session);
  const doc = await query;
  const dc = doc?.deliveryControl;
  if (!dc) {
    return { ...DEFAULT_DELIVERY_CONTROL };
  }

  return {
    orderAcceptanceMode:
      dc.orderAcceptanceMode === "selected_cities"
        ? "selected_cities"
        : "all_india",
    allowedCities: Array.isArray(dc.allowedCities)
      ? dc.allowedCities.map(normalizeCityName).filter(Boolean)
      : [...DEFAULT_DELIVERY_CONTROL.allowedCities],
    allowedPincodePrefixes: Array.isArray(dc.allowedPincodePrefixes)
      ? dc.allowedPincodePrefixes.map((p) => String(p || "").trim()).filter(Boolean)
      : [...DEFAULT_DELIVERY_CONTROL.allowedPincodePrefixes],
    shiprocketMode:
      dc.shiprocketMode === "all_over" ? "all_over" : "city_wise",
    shivpuriRadiusKm:
      dc.shivpuriRadiusKm != null && Number.isFinite(Number(dc.shivpuriRadiusKm))
        ? Math.max(0, Number(dc.shivpuriRadiusKm))
        : DEFAULT_DELIVERY_CONTROL.shivpuriRadiusKm,
    shivpuriMinOrderValue:
      dc.shivpuriMinOrderValue != null && Number.isFinite(Number(dc.shivpuriMinOrderValue))
        ? Math.max(0, Number(dc.shivpuriMinOrderValue))
        : DEFAULT_DELIVERY_CONTROL.shivpuriMinOrderValue,
    panIndiaMinOrderValue:
      dc.panIndiaMinOrderValue != null && Number.isFinite(Number(dc.panIndiaMinOrderValue))
        ? Math.max(0, Number(dc.panIndiaMinOrderValue))
        : DEFAULT_DELIVERY_CONTROL.panIndiaMinOrderValue,
    shivpuriOwnDelivery:
      dc.shivpuriOwnDelivery !== undefined
        ? Boolean(dc.shivpuriOwnDelivery)
        : DEFAULT_DELIVERY_CONTROL.shivpuriOwnDelivery,
    indoreNoRadiusLimit:
      dc.indoreNoRadiusLimit !== undefined
        ? Boolean(dc.indoreNoRadiusLimit)
        : DEFAULT_DELIVERY_CONTROL.indoreNoRadiusLimit,
    cityDeliveryRules: Array.isArray(dc.cityDeliveryRules)
      ? dc.cityDeliveryRules.map((rule) => ({
          city: normalizeCityName(rule?.city || ""),
          pincodePrefixes: Array.isArray(rule?.pincodePrefixes)
            ? rule.pincodePrefixes.map((p) => String(p || "").trim()).filter(Boolean)
            : [],
          mode: rule?.mode === "own_delivery" ? "own_delivery" : "shiprocket",
        }))
      : [...DEFAULT_DELIVERY_CONTROL.cityDeliveryRules],
  };
}

function formatAllowedCitiesLabel(deliveryControl) {
  const cities = (deliveryControl?.allowedCities || [])
    .map((c) => c.charAt(0).toUpperCase() + c.slice(1))
    .filter(Boolean);
  if (cities.length > 0) return cities.join(", ");
  const prefixes = (deliveryControl?.allowedPincodePrefixes || []).filter(Boolean);
  if (prefixes.length > 0) return `pincodes ${prefixes.map((p) => `${p}xxx`).join(", ")}`;
  return "selected service areas";
}

export function checkOrderServiceability(address = {}, deliveryControl = DEFAULT_DELIVERY_CONTROL) {
  if (!deliveryControl || deliveryControl.orderAcceptanceMode !== "selected_cities") {
    return { serviceable: true };
  }

  const pincode = resolveAddressPincode(address);
  const city = normalizeCityName(address?.city || "");
  const allowedPrefixes = deliveryControl.allowedPincodePrefixes || [];
  const allowedCities = deliveryControl.allowedCities || [];

  if (pincode) {
    if (allowedPrefixes.some((prefix) => pincode.startsWith(prefix))) {
      return { serviceable: true };
    }
    return {
      serviceable: false,
      message: `Currently we are delivering only in ${formatAllowedCitiesLabel(deliveryControl)}.`,
    };
  }

  if (city && allowedCities.some((allowed) => city.includes(allowed))) {
    return { serviceable: true };
  }

  return {
    serviceable: false,
    message: `Currently we are delivering only in ${formatAllowedCitiesLabel(deliveryControl)}.`,
  };
}

export function assertOrderServiceable(address = {}, deliveryControl = DEFAULT_DELIVERY_CONTROL) {
  const check = checkOrderServiceability(address, deliveryControl);
  if (!check.serviceable) {
    const err = new Error(check.message || "Delivery is not available at this address.");
    err.statusCode = 400;
    throw err;
  }
}

export function evaluateZoneForAddress({
  address = {},
  deliveryControl = DEFAULT_DELIVERY_CONTROL,
  shivpuriWarehouse = null,
} = {}) {
  const dc = deliveryControl || DEFAULT_DELIVERY_CONTROL;
  const pincode = resolveAddressPincode(address);
  const city = normalizeCityName(address?.city || "");
  const customerCoords = extractCoordsFromLocation(address?.location || address);
  const shivpuriCoords = extractCoordsFromLocation(shivpuriWarehouse?.location);
  const radiusKm = Number(dc.shivpuriRadiusKm ?? 7);

  let distanceToShivpuriKm = null;
  if (customerCoords && shivpuriCoords) {
    const meters = distanceMeters(
      customerCoords.lat,
      customerCoords.lng,
      shivpuriCoords.lat,
      shivpuriCoords.lng,
    );
    distanceToShivpuriKm = Number((meters / 1000).toFixed(2));
  }

  let inShivpuriZone = false;
  if (radiusKm > 0) {
    if (distanceToShivpuriKm !== null) {
      inShivpuriZone = distanceToShivpuriKm <= radiusKm;
    } else {
      inShivpuriZone = pincode
        ? pincode.startsWith("473")
        : city.includes("shivpuri") || city.includes("karera");
    }
  }

  if (inShivpuriZone) {
    const ownDelivery =
      dc.shiprocketMode === "all_over" ? false : Boolean(dc.shivpuriOwnDelivery);
    return {
      zone: "shivpuri_local",
      targetWarehouse: "shivpuri",
      minimumOrderValue: Number(dc.shivpuriMinOrderValue ?? 149),
      deliveryFee: 0,
      isLocalFreeDelivery: true,
      deliveryMode: ownDelivery ? "own_delivery" : "shiprocket",
      distanceToShivpuriKm,
    };
  }

  const isIndore = pincode
    ? pincode.startsWith("452") || pincode.startsWith("453")
    : city.includes("indore");

  const isShivpuriCityOutsideRadius = pincode
    ? pincode.startsWith("473")
    : city.includes("shivpuri") || city.includes("karera");

  const deliveryFee = isIndore || isShivpuriCityOutsideRadius ? 0 : 99;

  let deliveryMode = "shiprocket";
  if (dc.shiprocketMode === "city_wise") {
    const rules = Array.isArray(dc.cityDeliveryRules) ? dc.cityDeliveryRules : [];
    for (const rule of rules) {
      const prefixes = Array.isArray(rule?.pincodePrefixes) ? rule.pincodePrefixes : [];
      if (pincode && prefixes.some((prefix) => pincode.startsWith(prefix))) {
        // Only apply own_delivery rule to non-Shivpuri cities or when radius check didn't exclude it
        if (!prefixes.includes("473") && rule?.city !== "shivpuri") {
          deliveryMode = rule.mode === "own_delivery" ? "own_delivery" : "shiprocket";
        }
        break;
      }
      if (city && rule?.city && city.includes(rule.city) && rule.city !== "shivpuri") {
        deliveryMode = rule.mode === "own_delivery" ? "own_delivery" : "shiprocket";
        break;
      }
    }
  }

  return {
    zone: "pan_india",
    targetWarehouse: "indore",
    minimumOrderValue: Number(dc.panIndiaMinOrderValue ?? 499),
    deliveryFee,
    isLocalFreeDelivery: deliveryFee === 0,
    deliveryMode,
    distanceToShivpuriKm,
  };
}

export async function resolveZoneForAddress({
  address = {},
  deliveryControl = null,
  shivpuriWarehouse = null,
  session = null,
} = {}) {
  const dc = deliveryControl || (await getDeliveryControlSettings({ session }));
  let shivWh = shivpuriWarehouse;
  if (!shivWh) {
    const hubs = await getActiveHubWarehouses({ session });
    shivWh = hubs.shivpuriWarehouse;
  }
  return evaluateZoneForAddress({
    address,
    deliveryControl: dc,
    shivpuriWarehouse: shivWh,
  });
}

export function resolveOrderDeliveryMode(
  address = {},
  deliveryControl = DEFAULT_DELIVERY_CONTROL,
  shivpuriWarehouse = null,
) {
  return evaluateZoneForAddress({
    address,
    deliveryControl,
    shivpuriWarehouse,
  }).deliveryMode;
}
