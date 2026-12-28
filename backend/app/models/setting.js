import mongoose from "mongoose";
import {
    ALL_DELIVERY_PRICING_MODES,
    ALL_HANDLING_FEE_STRATEGIES,
} from "../constants/finance.js";

const settingSchema = new mongoose.Schema(
    {
        // General
        appName: {
            type: String,
            default: "Jain Aahar",
        },
        supportEmail: {
            type: String,
            default: "support@appzeto.com",
        },
        supportPhone: {
            type: String,
            default: "",
        },
        currencySymbol: {
            type: String,
            default: "₹",
        },
        currencyCode: {
            type: String,
            default: "INR",
        },
        timezone: {
            type: String,
            default: "Asia/Kolkata",
        },

        // Branding
        logoUrl: String,
        faviconUrl: String,
        primaryColor: {
            type: String,
            default: "#0ea5e9",
        },
        secondaryColor: {
            type: String,
            default: "#64748b",
        },

        // Legal
        companyName: {
            type: String,
            default: "JAINA ENTERPRISES",
        },
        taxId: String,
        address: {
            type: String,
            default: "Flat/Door/Block No. 00, SITA CENTRAL SCHOOL,\nKarera, Road/Street/Lane KARERA,\nDistrict SHIVPURI, MADHYA PRADESH - 473660",
        },

        // Social
        facebook: String,
        twitter: String,
        instagram: String,
        linkedin: String,
        youtube: String,

        // Apps
        playStoreLink: String,
        appStoreLink: String,

        // SEO
        metaTitle: String,
        metaDescription: String,
        metaKeywords: String,
        keywords: [{ type: String }], // Array for structured SEO keywords

        // Optional: multi-tenant (null = default tenant)
        tenantId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            index: true,
        },

        // Returns / logistics configuration
        returnDeliveryCommission: {
            // Flat amount per return pickup, paid by seller
            type: Number,
            default: 0,
        },

        /**
         * Finance / delivery pricing rules (single source of truth).
         * Existing keys are kept for backward compatibility.
         */
        deliveryPricingMode: {
            type: String,
            enum: ALL_DELIVERY_PRICING_MODES,
            default: "distance_based",
        },
        pricingMode: {
            type: String,
            enum: ALL_DELIVERY_PRICING_MODES,
            default: "distance_based",
        },
        customerBaseDeliveryFee: {
            type: Number,
            default: 30,
            min: 0,
        },
        riderBasePayout: {
            type: Number,
            default: 30,
            min: 0,
        },
        baseDeliveryCharge: {
            type: Number,
            default: 30,
            min: 0,
        },
        baseDistanceCapacityKm: {
            type: Number,
            default: 0.5,
            min: 0,
        },
        incrementalKmSurcharge: {
            type: Number,
            default: 10,
            min: 0,
        },
        deliveryPartnerRatePerKm: {
            type: Number,
            default: 5,
            min: 0,
        },
        fleetCommissionRatePerKm: {
            type: Number,
            default: 5,
            min: 0,
        },
        fixedDeliveryFee: {
            type: Number,
            default: 30,
            min: 0,
        },
        handlingFeeStrategy: {
            type: String,
            enum: ALL_HANDLING_FEE_STRATEGIES,
            default: "highest_category_fee",
        },
        codEnabled: {
            type: Boolean,
            default: true,
        },
        /** Default shipping weight in kg for Shiprocket rate calculation when product lacks shippingWeight */
        defaultShippingWeightKg: {
            type: Number,
            default: 0.5,
            min: 0.1,
        },
        /** Optional buffer amount (₹) added to Shiprocket estimated rate. 0 = no buffer */
        shippingBuffer: {
            type: Number,
            default: 0,
            min: 0,
        },
        onlineEnabled: {
            type: Boolean,
            default: true,
        },
        lowStockAlertsEnabled: {
            type: Boolean,
            default: true,
        },
        productApproval: {
            sellerCreateRequiresApproval: {
                type: Boolean,
                default: false,
            },
            sellerEditRequiresApproval: {
                type: Boolean,
                default: false,
            },
        },
        categoriesBanner: {
            image: {
                type: String,
                default: "",
            },
            badgeText: {
                type: String,
                default: "KIRANA STORE",
            },
            title: {
                type: String,
                default: "Everything you need, in one place",
            },
            buttonText: {
                type: String,
                default: "Shop Now",
            },
            buttonLink: {
                type: String,
                default: "/",
            },
            isVisible: {
                type: Boolean,
                default: true,
            },
        },
        /**
         * Refer & Earn program. Rewards are coins credited to the customer
         * wallet (1 coin = 1 INR). Percentage rewards are calculated on the
         * qualifying order's net item value (product subtotal - discount;
         * delivery, handling, tip and tax excluded).
         */
        referralProgram: {
            enabled: { type: Boolean, default: false },
            referrerReward: {
                type: { type: String, enum: ["fixed", "percentage"], default: "fixed" },
                value: { type: Number, default: 0, min: 0 },
                maxCoins: { type: Number, default: 0, min: 0 },
            },
            referredReward: {
                type: { type: String, enum: ["fixed", "percentage"], default: "fixed" },
                value: { type: Number, default: 0, min: 0 },
                maxCoins: { type: Number, default: 0, min: 0 },
            },
            minOrderValue: { type: Number, default: 0, min: 0 },
            // Days after signup within which the first eligible order must be
            // placed. 0 = no expiry.
            validityDays: { type: Number, default: 0, min: 0 },
        },
        homeVideoBanner: {
            videoUrl: {
                type: String,
                default: "",
            },
            isVisible: {
                type: Boolean,
                default: false,
            },
        },
        deliveryControl: {
            orderAcceptanceMode: {
                type: String,
                enum: ["all_india", "selected_cities"],
                default: "all_india",
            },
            allowedCities: {
                type: [String],
                default: ["shivpuri", "karera"],
            },
            allowedPincodePrefixes: {
                type: [String],
                default: ["473"],
            },
            shiprocketMode: {
                type: String,
                enum: ["all_over", "city_wise"],
                default: "city_wise",
            },
            shivpuriRadiusKm: {
                type: Number,
                default: 7,
                min: 0,
            },
            shivpuriMinOrderValue: {
                type: Number,
                default: 149,
                min: 0,
            },
            panIndiaMinOrderValue: {
                type: Number,
                default: 499,
                min: 0,
            },
            shivpuriOwnDelivery: {
                type: Boolean,
                default: true,
            },
            indoreNoRadiusLimit: {
                type: Boolean,
                default: true,
            },
            cityDeliveryRules: {
                type: [
                    {
                        city: { type: String, trim: true, lowercase: true },
                        pincodePrefixes: { type: [String], default: [] },
                        mode: {
                            type: String,
                            enum: ["own_delivery", "shiprocket"],
                            default: "own_delivery",
                        },
                    },
                ],
                default: [
                    {
                        city: "shivpuri",
                        pincodePrefixes: ["473"],
                        mode: "own_delivery",
                    },
                ],
            },
        },
    },
    {
        timestamps: true,
    }
);

settingSchema.pre("save", function syncFinanceAliases(next) {
    if (!this.pricingMode && this.deliveryPricingMode) {
        this.pricingMode = this.deliveryPricingMode;
    }
    if (!this.deliveryPricingMode && this.pricingMode) {
        this.deliveryPricingMode = this.pricingMode;
    }

    if (this.baseDeliveryCharge == null) {
        this.baseDeliveryCharge = this.customerBaseDeliveryFee ?? 30;
    }
    if (this.customerBaseDeliveryFee == null) {
        this.customerBaseDeliveryFee = this.baseDeliveryCharge ?? 30;
    }

    if (this.riderBasePayout == null) {
        this.riderBasePayout = this.baseDeliveryCharge ?? this.customerBaseDeliveryFee ?? 30;
    }

    if (this.fleetCommissionRatePerKm == null && this.deliveryPartnerRatePerKm != null) {
        this.fleetCommissionRatePerKm = this.deliveryPartnerRatePerKm;
    }
    if (this.deliveryPartnerRatePerKm == null && this.fleetCommissionRatePerKm != null) {
        this.deliveryPartnerRatePerKm = this.fleetCommissionRatePerKm;
    }

    if (this.fixedDeliveryFee == null) {
        this.fixedDeliveryFee = this.baseDeliveryCharge ?? this.customerBaseDeliveryFee ?? 30;
    }

    next();
});

export default mongoose.model("Setting", settingSchema);
