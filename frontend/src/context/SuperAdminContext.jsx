// admin/src/context/SuperAdminContext.jsx
import { createContext, useState, useCallback } from 'react';
import axios from 'axios';
import { toast } from 'react-toastify';

export const SuperAdminContext = createContext();

const SuperAdminContextProvider = ({ children }) => {
  const backendUrl = import.meta.env.VITE_BACKEND_URL;
  const [saToken, setSaToken] = useState(localStorage.getItem('saToken') || '');
  const [salons, setSalons] = useState([]);
  const [dashData, setDashData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [pendingSalonCount, setPendingSalonCount] = useState(0);

  const logout = useCallback(() => {
    localStorage.removeItem('saToken');
    setSaToken('');
    setSalons([]);
    setDashData(null);
    setPendingSalonCount(0);
  }, []);

  // Auto-logout on 401 (expired / invalid token)
  const handle401 = useCallback((error) => {
    if (error?.response?.status === 401) {
      toast.error('Session expired. Please login again.');
      logout();
      return true;
    }
    return false;
  }, [logout]);

  const getDashboard = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${backendUrl}/api/super-admin/dashboard`, {
        headers: { superadmintoken: saToken },
      });
      if (data.success) setDashData(data.dashData);
      return data;
    } catch (error) {
      if (!handle401(error)) toast.error('Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  const getAllSalons = async (params = {}) => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${backendUrl}/api/super-admin/salons`, {
        headers: { superadmintoken: saToken },
        params,
      });
      if (data.success) setSalons(data.salons);
      return data;
    } catch (error) {
      if (!handle401(error)) toast.error('Failed to fetch salons');
    } finally {
      setLoading(false);
    }
  };

  const createSalon = async (formData) => {
    setLoading(true);
    try {
      const { data } = await axios.post(`${backendUrl}/api/super-admin/salons`, formData, {
        headers: { superadmintoken: saToken, 'Content-Type': 'multipart/form-data' },
      });
      return data;
    } catch (error) {
      if (handle401(error)) return { success: false, message: 'Session expired' };
      return { success: false, message: error.response?.data?.message || error.message };
    } finally {
      setLoading(false);
    }
  };

  const updateSalonStatus = async (shopId, status) => {
    try {
      const { data } = await axios.patch(
        `${backendUrl}/api/super-admin/salons/${shopId}/status`,
        { status },
        { headers: { superadmintoken: saToken } }
      );
      if (data.success) {
        setSalons((prev) =>
          prev.map((s) => (s.shopId === shopId ? { ...s, status } : s))
        );
        toast.success(data.message);
      }
      return data;
    } catch (error) {
      if (!handle401(error)) toast.error('Failed to update status');
    }
  };

  const getSalonStats = async (shopId) => {
    try {
      const { data } = await axios.get(
        `${backendUrl}/api/super-admin/salons/${shopId}/stats`,
        { headers: { superadmintoken: saToken } }
      );
      return data;
    } catch (error) {
      handle401(error);
      return { success: false };
    }
  };

  const getSalonById = async (shopId) => {
    try {
      const { data } = await axios.get(
        `${backendUrl}/api/super-admin/salons/${shopId}`,
        { headers: { superadmintoken: saToken } }
      );
      return data;
    } catch (error) {
      handle401(error);
      return { success: false };
    }
  };

  const updateSalon = async (shopId, formData) => {
    try {
      const { data } = await axios.put(
        `${backendUrl}/api/super-admin/salons/${shopId}`,
        formData,
        { headers: { superadmintoken: saToken, 'Content-Type': 'multipart/form-data' } }
      );
      if (data.success) {
        setSalons((prev) => prev.map((s) => (s.shopId === shopId ? { ...s, ...data.salon } : s)));
        toast.success('Salon updated successfully');
      }
      return data;
    } catch (error) {
      if (handle401(error)) return { success: false, message: 'Session expired' };
      return { success: false, message: error.message };
    }
  };

  const deleteSalon = async (shopId) => {
    try {
      const { data } = await axios.delete(
        `${backendUrl}/api/super-admin/salons/${shopId}`,
        { headers: { superadmintoken: saToken } }
      );
      if (data.success) {
        setSalons((prev) => prev.filter((s) => s.shopId !== shopId));
        toast.success('Salon deleted');
      }
      return data;
    } catch (error) {
      if (handle401(error)) return { success: false, message: 'Session expired' };
      return { success: false, message: error.message };
    }
  };

  const refreshPendingCount = async () => {
    try {
      const { data } = await axios.get(`${backendUrl}/api/super-admin/salon-requests`, {
        headers: { superadmintoken: saToken }, params: { status: 'pending' },
      });
      if (data.success) setPendingSalonCount(data.requests.length);
    } catch (error) { handle401(error); }
  };

  const getSalonRequests = async (params = {}) => {
    try {
      const { data } = await axios.get(`${backendUrl}/api/super-admin/salon-requests`, {
        headers: { superadmintoken: saToken }, params,
      });
      if (data.success && (!params.status || params.status === 'pending')) {
        setPendingSalonCount(data.requests.filter((r) => r.status === 'pending').length);
      }
      return data;
    } catch (error) {
      handle401(error);
      return { success: false };
    }
  };

  const approveSalonRequest = async (id) => {
    try {
      const { data } = await axios.post(
        `${backendUrl}/api/super-admin/salon-requests/${id}/approve`,
        {},
        { headers: { superadmintoken: saToken } }
      );
      if (data.success) setPendingSalonCount((c) => Math.max(0, c - 1));
      return data;
    } catch (error) {
      if (handle401(error)) return { success: false, message: 'Session expired' };
      return { success: false, message: error.message };
    }
  };

  const updateSalonRequest = async (id, body) => {
    try {
      const { data } = await axios.put(
        `${backendUrl}/api/super-admin/salon-requests/${id}`,
        body,
        { headers: { superadmintoken: saToken } }
      );
      return data;
    } catch (error) {
      if (handle401(error)) return { success: false, message: 'Session expired' };
      return { success: false, message: error.message };
    }
  };

  const deleteSalonRequest = async (id) => {
    try {
      const { data } = await axios.delete(
        `${backendUrl}/api/super-admin/salon-requests/${id}`,
        { headers: { superadmintoken: saToken } }
      );
      if (data.success) setPendingSalonCount((c) => Math.max(0, c - 1));
      return data;
    } catch (error) {
      if (handle401(error)) return { success: false, message: 'Session expired' };
      return { success: false, message: error.message };
    }
  };

  const value = {
    saToken, setSaToken, backendUrl, loading,
    salons, dashData, pendingSalonCount, refreshPendingCount,
    getDashboard, getAllSalons, createSalon, logout,
    updateSalonStatus, getSalonStats, getSalonById, updateSalon, deleteSalon,
    getSalonRequests, approveSalonRequest, updateSalonRequest, deleteSalonRequest,
  };

  return <SuperAdminContext.Provider value={value}>{children}</SuperAdminContext.Provider>;
};

export default SuperAdminContextProvider;
