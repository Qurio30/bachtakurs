import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

// Axios Instance mit Interceptors
const api = axios.create({
  baseURL: API_URL,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request Interceptor - Token hinzufügen
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor - Fehlerbehandlung
api.interceptors.response.use(
  (response) => response.data,
  (error) => {
    if (error.response?.status === 401) {
      // Token abgelaufen oder ungültig
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/';
    }
    return Promise.reject(error.response?.data || { error: 'Netzwerkfehler' });
  }
);

// ============ AUTH ============
export const authAPI = {
  login: (email, password) => api.post('/auth/login', { email, password }),
  register: (data) => api.post('/auth/register', data),
  logout: () => api.post('/auth/logout'),
  getMe: () => api.get('/auth/me'),
  verifyToken: () => api.post('/auth/verify'),
  changePassword: (currentPassword, newPassword) =>
    api.put('/auth/password', { currentPassword, newPassword }),
};

// ============ USERS ============
export const usersAPI = {
  getAll: (params) => api.get('/users', { params }),
  getOnline: () => api.get('/users/online'),
  getTeachers: () => api.get('/users/teachers'),
  getById: (id) => api.get(`/users/${id}`),
  updateProfile: (data) => api.put('/users/profile', data),
  updateRole: (id, role) => api.put(`/users/${id}/role`, { role }),
  delete: (id) => api.delete(`/users/${id}`),
};

// ============ COURSES ============
export const coursesAPI = {
  getAll: (params) => api.get('/courses', { params }),
  getCategories: () => api.get('/courses/categories'),
  getMy: () => api.get('/courses/my'),
  getById: (id) => api.get(`/courses/${id}`),
  create: (data) => api.post('/courses', data),
  update: (id, data) => api.put(`/courses/${id}`, data),
  delete: (id) => api.delete(`/courses/${id}`),
  enroll: (id) => api.post(`/courses/${id}/enroll`),
  unenroll: (id) => api.delete(`/courses/${id}/enroll`),
};

// ============ VIDEOS ============
export const videosAPI = {
  getAll: (params) => api.get('/videos', { params }),
  getById: (id) => api.get(`/videos/${id}`),
  create: (data) => api.post('/videos', data),
  update: (id, data) => api.put(`/videos/${id}`, data),
  delete: (id) => api.delete(`/videos/${id}`),
};

// ============ PROGRESS ============
export const progressAPI = {
  getOverview: () => api.get('/progress'),
  getVideoProgress: (videoId) => api.get(`/progress/video/${videoId}`),
  saveVideoProgress: (videoId, data) => api.post(`/progress/video/${videoId}`, data),
  markVideoComplete: (videoId) => api.post(`/progress/video/${videoId}/complete`),
  getCourseProgress: (courseId) => api.get(`/progress/course/${courseId}`),
};

// ============ CHAT ============
export const chatAPI = {
  getRooms: () => api.get('/chat/rooms'),
  getRoom: (id) => api.get(`/chat/rooms/${id}`),
  getMessages: (roomId, params) => api.get(`/chat/rooms/${roomId}/messages`, { params }),
  sendMessage: (roomId, data) => api.post(`/chat/rooms/${roomId}/messages`, data),
  createRoom: (data) => api.post('/chat/rooms', data),
  addMember: (roomId, userId) => api.post(`/chat/rooms/${roomId}/members`, { user_id: userId }),
  leaveRoom: (roomId) => api.delete(`/chat/rooms/${roomId}/leave`),
  getDirectChat: (userId) => api.get(`/chat/direct/${userId}`),
};

export default api;
