import React, { useContext, useEffect, useState } from 'react';
import { AppContext } from '../context/AppContext';
import { ShopContext } from '../context/ShopContext';
import axios from 'axios';
import { toast } from 'react-toastify';
import { useNavigate, useParams } from 'react-router-dom';
import { Eye, EyeOff, Scissors } from 'lucide-react';

const ShopLogin = () => {
  const { shopSlug } = useParams();
  const { currentShop } = useContext(ShopContext);
  const { backendUrl, token, setToken, loadUserProfileData } = useContext(AppContext);
  const navigate = useNavigate();

  const [state, setState] = useState('Login');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const shopName = currentShop?.shopName || (shopSlug ? shopSlug.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Salon');
  const s = shopSlug || '';

  useEffect(() => {
    if (token) navigate(`/${s}`);
  }, [token]);

  const onSubmitHandler = async (e) => {
    e.preventDefault();
    if (!/^\d{10}$/.test(phone)) {
      toast.error('Enter a valid 10-digit mobile number');
      return;
    }
    setLoading(true);
    try {
      if (state === 'Sign Up') {
        const { data } = await axios.post(`${backendUrl}/api/user/register`, { name, phone, password, shopId: currentShop?.shopId || '' });
        if (data.success) {
          localStorage.setItem('token', data.token);
          setToken(data.token);
          await loadUserProfileData(data.token);
        } else {
          toast.error(data.message);
        }
      } else {
        const { data } = await axios.post(`${backendUrl}/api/user/login`, { phone, password, shopId: currentShop?.shopId || '' });
        if (data.success) {
          localStorage.setItem('token', data.token);
          setToken(data.token);
          await loadUserProfileData(data.token);
        } else {
          toast.error(data.message);
        }
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Server error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-2xl shadow-xl border border-gray-100 overflow-hidden">
          {/* Header */}
          <div className="bg-gradient-to-r from-primary to-blue-600 p-8 text-center">
            <div className="w-14 h-14 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-3">
              {currentShop?.logo
                ? <img src={currentShop.logo} alt={shopName} className="w-10 h-10 rounded-xl object-cover" />
                : <Scissors size={26} className="text-white" />}
            </div>
            <h1 className="text-2xl font-bold text-white">{shopName}</h1>
            <p className="text-white/70 text-sm mt-1">
              {state === 'Login' ? 'Sign in to your account' : 'Create a new account'}
            </p>
          </div>

          <div className="p-8">
            {/* Toggle */}
            <div className="flex bg-gray-100 rounded-xl p-1 mb-6">
              {['Login', 'Sign Up'].map(tab => (
                <button key={tab} onClick={() => setState(tab)}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium transition-all
                    ${state === tab ? 'bg-white text-primary shadow-sm' : 'text-gray-500'}`}>
                  {tab}
                </button>
              ))}
            </div>

            <form onSubmit={onSubmitHandler} className="space-y-4">
              {state === 'Sign Up' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">Full Name</label>
                  <input
                    type="text" value={name} onChange={e => setName(e.target.value)} required
                    placeholder="Your full name"
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">Mobile Number</label>
                <div className="flex">
                  <span className="inline-flex items-center px-3 border border-r-0 border-gray-200 rounded-l-xl bg-gray-50 text-gray-500 text-sm">+91</span>
                  <input
                    type="tel" value={phone} onChange={e => { const v = e.target.value.replace(/\D/g, ''); if (v.length <= 10) setPhone(v); }}
                    required placeholder="10-digit mobile number" maxLength={10}
                    className="flex-1 border border-gray-200 rounded-r-xl px-4 py-3 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)}
                    required placeholder={state === 'Sign Up' ? 'Min 8 characters' : 'Enter your password'}
                    className="w-full border border-gray-200 rounded-xl px-4 py-3 pr-12 text-sm focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                  <button type="button" onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <button type="submit" disabled={loading}
                className="w-full bg-primary hover:bg-primary/90 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-all flex items-center justify-center gap-2">
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Please wait...
                  </>
                ) : state === 'Login' ? 'Sign In' : 'Create Account'}
              </button>
            </form>

            <p className="text-center text-xs text-gray-400 mt-5">
              {state === 'Login' ? "Don't have an account? " : 'Already have an account? '}
              <button onClick={() => setState(state === 'Login' ? 'Sign Up' : 'Login')}
                className="text-primary hover:underline font-medium">
                {state === 'Login' ? 'Sign Up' : 'Sign In'}
              </button>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShopLogin;
