import React, { createContext, useContext, useState, useEffect } from 'react';
import { toast } from 'react-hot-toast';
import { authAPI } from '../services/api';
import { initSocket, disconnectSocket } from '../services/socket';

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth muss innerhalb eines AuthProvider verwendet werden');
  }
  return context;
};

// Demo-Benutzer für Fallback (wenn Backend nicht läuft)
const demoUsers = [
  { id: 1, email: 'admin@kursapp.de', password: '123456', name: 'Administrator', role: 'admin' },
  { id: 2, email: 'lehrer@example.com', password: '123456', name: 'Max Mustermann', role: 'teacher' },
  { id: 3, email: 'schueler@example.com', password: '123456', name: 'Anna Schmidt', role: 'student' }
];

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [backendAvailable, setBackendAvailable] = useState(true);

  useEffect(() => {
    checkAuth();
  }, []);

  const checkAuth = async () => {
    const token = localStorage.getItem('token');
    const savedUser = localStorage.getItem('user');

    if (token && savedUser) {
      try {
        // Versuche Token zu verifizieren
        const response = await authAPI.verifyToken();
        setUser(response.user);
        initSocket(token);
        setBackendAvailable(true);
      } catch (error) {
        // Token ungültig oder Backend nicht erreichbar
        if (error.error === 'Netzwerkfehler' || !error.error) {
          // Backend nicht erreichbar, nutze lokale Daten
          setUser(JSON.parse(savedUser));
          setBackendAvailable(false);
        } else {
          // Token ungültig
          localStorage.removeItem('token');
          localStorage.removeItem('user');
        }
      }
    }
    setLoading(false);
  };

  const login = async (email, password) => {
    try {
      setLoading(true);

      // Versuche Backend-Login
      try {
        const response = await authAPI.login(email, password);

        localStorage.setItem('token', response.token);
        localStorage.setItem('user', JSON.stringify(response.user));

        setUser(response.user);
        setBackendAvailable(true);

        // Socket verbinden
        initSocket(response.token);

        toast.success(`Willkommen zurück, ${response.user.name}!`);
        return { success: true };
      } catch (error) {
        // Wenn Backend nicht erreichbar, nutze Demo-Login
        if (error.error === 'Netzwerkfehler' || !error.error) {
          console.log('Backend nicht erreichbar, nutze Demo-Modus');
          setBackendAvailable(false);

          const foundUser = demoUsers.find(u => u.email === email && u.password === password);

          if (foundUser) {
            const userData = {
              id: foundUser.id,
              email: foundUser.email,
              name: foundUser.name,
              role: foundUser.role
            };

            setUser(userData);
            localStorage.setItem('user', JSON.stringify(userData));
            localStorage.setItem('token', 'demo-token');
            toast.success(`Willkommen zurück, ${userData.name}! (Demo-Modus)`);
            return { success: true };
          } else {
            toast.error('Ungültige Anmeldedaten');
            return { success: false, error: 'Ungültige Anmeldedaten' };
          }
        }

        toast.error(error.error || 'Login fehlgeschlagen');
        return { success: false, error: error.error || 'Login fehlgeschlagen' };
      }
    } finally {
      setLoading(false);
    }
  };

  const register = async (name, email, password, role = 'student') => {
    try {
      setLoading(true);

      try {
        const response = await authAPI.register({ name, email, password, role });

        localStorage.setItem('token', response.token);
        localStorage.setItem('user', JSON.stringify(response.user));

        setUser(response.user);
        setBackendAvailable(true);

        // Socket verbinden
        initSocket(response.token);

        toast.success(`Registrierung erfolgreich! Willkommen, ${response.user.name}!`);
        return { success: true };
      } catch (error) {
        // Wenn Backend nicht erreichbar, nutze Demo-Registrierung
        if (error.error === 'Netzwerkfehler' || !error.error) {
          setBackendAvailable(false);

          const userData = {
            id: Date.now(),
            email,
            name,
            role: role === 'teacher' ? 'student' : role // Lehrer müssen von Admin erstellt werden
          };

          setUser(userData);
          localStorage.setItem('user', JSON.stringify(userData));
          localStorage.setItem('token', 'demo-token');
          toast.success(`Registrierung erfolgreich! Willkommen, ${name}! (Demo-Modus)`);
          return { success: true };
        }

        toast.error(error.error || 'Registrierung fehlgeschlagen');
        return { success: false, error: error.error || 'Registrierung fehlgeschlagen' };
      }
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      if (backendAvailable) {
        await authAPI.logout();
      }
    } catch (error) {
      console.log('Logout Error:', error);
    }

    disconnectSocket();
    setUser(null);
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    toast.success('Erfolgreich abgemeldet');
  };

  const updateProfile = async (data) => {
    try {
      if (backendAvailable) {
        const response = await authAPI.getMe();
        setUser(response);
        localStorage.setItem('user', JSON.stringify(response));
      } else {
        const updatedUser = { ...user, ...data };
        setUser(updatedUser);
        localStorage.setItem('user', JSON.stringify(updatedUser));
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: error.error };
    }
  };

  const value = {
    user,
    login,
    register,
    logout,
    updateProfile,
    loading,
    isAuthenticated: !!user,
    isTeacher: user?.role === 'teacher' || user?.role === 'admin',
    isAdmin: user?.role === 'admin',
    backendAvailable
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
