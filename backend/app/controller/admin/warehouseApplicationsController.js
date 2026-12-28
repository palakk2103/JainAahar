import { handleResponse } from "../../utils/helper.js";
import getPagination from "../../utils/pagination.js";
import Warehouse from "../../models/warehouse.js";
import {
  approveWarehouseApplicationById,
  getPendingWarehouseApplications,
  rejectWarehouseApplicationById,
  getActiveWarehousesList,
} from "../../services/admin/warehouseApplicationService.js";

export const getPendingWarehouses = async (req, res) => {
  try {
    const { q = "", status = "pending" } = req.query;
    const { page, limit, skip } = getPagination(req, { defaultLimit: 25, maxLimit: 100 });

    const data = await getPendingWarehouseApplications({ q, status, page, limit, skip });
    return handleResponse(res, 200, "Pending warehouse applications fetched", data);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getActiveWarehouses = async (req, res) => {
  try {
    const { q = "" } = req.query;
    const { page, limit, skip } = getPagination(req, { defaultLimit: 25, maxLimit: 100 });

    const data = await getActiveWarehousesList({ q, page, limit, skip });
    return handleResponse(res, 200, "Active warehouses fetched", data);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const approveWarehouseApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const warehouse = await approveWarehouseApplicationById({ warehouseId: id, reviewedBy: req.user.id });

    if (!warehouse) {
      return handleResponse(res, 404, "Warehouse not found");
    }

    return handleResponse(res, 200, "Warehouse approved successfully", warehouse);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const rejectWarehouseApplication = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};
    const warehouse = await rejectWarehouseApplicationById({
      warehouseId: id,
      reviewedBy: req.user.id,
      reason,
    });

    if (!warehouse) {
      return handleResponse(res, 404, "Warehouse not found");
    }

    return handleResponse(res, 200, "Warehouse application rejected", warehouse);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const updateWarehouseByAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      warehouseName,
      city,
      pincode,
      address,
      shiprocketPickupLocation,
      lat,
      lng,
    } = req.body || {};

    const warehouse = await Warehouse.findById(id);
    if (!warehouse) {
      return handleResponse(res, 404, "Warehouse not found");
    }

    const updatedName = warehouseName || name;
    if (updatedName) {
      warehouse.warehouseName = updatedName;
      warehouse.name = updatedName;
    }
    if (city !== undefined) warehouse.city = city;
    if (pincode !== undefined) warehouse.pincode = pincode;
    if (address !== undefined) warehouse.address = address;
    if (shiprocketPickupLocation !== undefined) {
      warehouse.shiprocketPickupLocation = shiprocketPickupLocation;
    }

    if (lat !== undefined && lat !== "" && lng !== undefined && lng !== "") {
      const latNum = Number(lat);
      const lngNum = Number(lng);
      if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
        return handleResponse(res, 400, "Invalid latitude");
      }
      if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
        return handleResponse(res, 400, "Invalid longitude");
      }
      warehouse.location = { type: "Point", coordinates: [lngNum, latNum] };
    }

    await warehouse.save();
    return handleResponse(res, 200, "Warehouse updated successfully", warehouse);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};
