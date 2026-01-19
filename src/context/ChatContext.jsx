import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { toast } from 'react-hot-toast';
import { chatAPI, usersAPI } from '../services/api';
import {
  getSocket,
  joinRoom,
  leaveRoom,
  onMessage,
  onTyping,
  onUserOnline,
  onUserOffline,
  onUsersOnline,
  sendTyping as emitTyping,
  markAsRead
} from '../services/socket';
import { useAuth } from './AuthContext';

const ChatContext = createContext();

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error('useChat muss innerhalb eines ChatProvider verwendet werden');
  }
  return context;
};

// Demo-Daten für Fallback
const demoMessages = [
  {
    id: 1,
    content: 'Willkommen im Chat! Bei Fragen einfach hier schreiben.',
    user_id: 2,
    user_name: 'Max Mustermann',
    user_role: 'teacher',
    created_at: new Date(Date.now() - 3600000).toISOString(),
    type: 'text'
  },
  {
    id: 2,
    content: 'Danke! Freue mich auf die Kurse!',
    user_id: 3,
    user_name: 'Anna Schmidt',
    user_role: 'student',
    created_at: new Date(Date.now() - 3000000).toISOString(),
    type: 'text'
  }
];

const demoOnlineUsers = [
  { id: 2, name: 'Max Mustermann', role: 'teacher', is_online: true },
  { id: 3, name: 'Anna Schmidt', role: 'student', is_online: true },
  { id: 4, name: 'Maria Weber', role: 'student', is_online: false }
];

export const ChatProvider = ({ children }) => {
  const { user, backendAvailable } = useAuth();
  const [rooms, setRooms] = useState([]);
  const [currentRoom, setCurrentRoom] = useState(null);
  const [messages, setMessages] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [typingUsers, setTypingUsers] = useState({});
  const [isConnected, setIsConnected] = useState(false);
  const [loading, setLoading] = useState(false);

  // Räume laden
  const loadRooms = useCallback(async () => {
    if (!user) return;

    try {
      if (backendAvailable) {
        const data = await chatAPI.getRooms();
        setRooms(data);
      } else {
        // Demo-Räume
        setRooms([{
          id: 1,
          name: 'Allgemeiner Chat',
          type: 'group',
          member_count: 4,
          last_message: 'Hallo zusammen!',
          unread_count: 0
        }]);
      }
    } catch (error) {
      console.error('Error loading rooms:', error);
    }
  }, [user, backendAvailable]);

  // Nachrichten für einen Raum laden
  const loadMessages = useCallback(async (roomId) => {
    if (!roomId) return;

    try {
      setLoading(true);
      if (backendAvailable) {
        const data = await chatAPI.getMessages(roomId);
        setMessages(data);
      } else {
        setMessages(demoMessages);
      }
    } catch (error) {
      console.error('Error loading messages:', error);
      setMessages(demoMessages);
    } finally {
      setLoading(false);
    }
  }, [backendAvailable]);

  // Online-Benutzer laden
  const loadOnlineUsers = useCallback(async () => {
    try {
      if (backendAvailable) {
        const data = await usersAPI.getOnline();
        setOnlineUsers(data);
      } else {
        setOnlineUsers(demoOnlineUsers);
      }
    } catch (error) {
      setOnlineUsers(demoOnlineUsers);
    }
  }, [backendAvailable]);

  // Socket Events einrichten
  useEffect(() => {
    if (!user) return;

    const socket = getSocket();
    if (!socket) {
      setIsConnected(false);
      return;
    }

    setIsConnected(socket.connected);

    // Neue Nachricht empfangen
    const unsubMessage = onMessage((message) => {
      if (message.room_id === currentRoom?.id) {
        setMessages(prev => [...prev, message]);
      }

      // Unread-Count in Räumen aktualisieren
      setRooms(prev => prev.map(room =>
        room.id === message.room_id
          ? { ...room, last_message: message.content, unread_count: room.id !== currentRoom?.id ? (room.unread_count || 0) + 1 : 0 }
          : room
      ));
    });

    // Typing Indicator
    const unsubTyping = onTyping(({ roomId, userId, userName, isTyping }) => {
      setTypingUsers(prev => {
        if (isTyping) {
          return { ...prev, [roomId]: { userId, userName } };
        } else {
          const { [roomId]: _, ...rest } = prev;
          return rest;
        }
      });
    });

    // Online-Status Updates
    const unsubOnline = onUserOnline(({ userId, name, avatar }) => {
      setOnlineUsers(prev => {
        const exists = prev.find(u => u.id === userId);
        if (exists) {
          return prev.map(u => u.id === userId ? { ...u, is_online: true } : u);
        }
        return [...prev, { id: userId, name, avatar, is_online: true }];
      });
    });

    const unsubOffline = onUserOffline(({ userId }) => {
      setOnlineUsers(prev => prev.map(u =>
        u.id === userId ? { ...u, is_online: false } : u
      ));
    });

    const unsubUsersOnline = onUsersOnline((users) => {
      setOnlineUsers(users);
    });

    // Cleanup
    return () => {
      unsubMessage?.();
      unsubTyping?.();
      unsubOnline?.();
      unsubOffline?.();
      unsubUsersOnline?.();
    };
  }, [user, currentRoom]);

  // Initial laden
  useEffect(() => {
    if (user) {
      loadRooms();
      loadOnlineUsers();
    }
  }, [user, loadRooms, loadOnlineUsers]);

  // Raum wechseln
  const selectRoom = useCallback(async (room) => {
    if (currentRoom) {
      leaveRoom(currentRoom.id);
    }

    setCurrentRoom(room);
    joinRoom(room.id);
    await loadMessages(room.id);
    markAsRead(room.id);

    // Unread-Count zurücksetzen
    setRooms(prev => prev.map(r =>
      r.id === room.id ? { ...r, unread_count: 0 } : r
    ));
  }, [currentRoom, loadMessages]);

  // Nachricht senden
  const sendMessage = async (content, type = 'text', fileUrl = null, fileName = null) => {
    if (!currentRoom || !content.trim()) return;

    try {
      if (backendAvailable) {
        const message = await chatAPI.sendMessage(currentRoom.id, {
          content,
          type,
          file_url: fileUrl,
          file_name: fileName
        });

        // Nachricht wird über Socket empfangen, aber wir fügen sie lokal hinzu falls Socket verzögert
        setMessages(prev => {
          if (prev.find(m => m.id === message.id)) return prev;
          return [...prev, message];
        });
      } else {
        // Demo-Modus
        const newMessage = {
          id: Date.now(),
          content,
          type,
          file_url: fileUrl,
          file_name: fileName,
          user_id: user.id,
          user_name: user.name,
          user_role: user.role,
          created_at: new Date().toISOString()
        };
        setMessages(prev => [...prev, newMessage]);

        // Simulierte Antwort
        if (type === 'text') {
          setTimeout(() => {
            const responses = [
              'Das ist eine sehr gute Frage! Lassen Sie mich das erklären...',
              'Ich verstehe Ihr Problem. Hier ist die Lösung:',
              'Gerne helfe ich Ihnen dabei.',
            ];
            const randomResponse = responses[Math.floor(Math.random() * responses.length)];

            setMessages(prev => [...prev, {
              id: Date.now() + 1,
              content: randomResponse,
              type: 'text',
              user_id: 2,
              user_name: 'Max Mustermann',
              user_role: 'teacher',
              created_at: new Date().toISOString()
            }]);
          }, 1500);
        }
      }
    } catch (error) {
      toast.error('Fehler beim Senden der Nachricht');
    }
  };

  // Typing Status senden
  const sendTyping = (isTyping) => {
    if (currentRoom) {
      emitTyping(currentRoom.id, isTyping);
    }
  };

  // Direkten Chat starten
  const startDirectChat = async (userId) => {
    try {
      if (backendAvailable) {
        const room = await chatAPI.getDirectChat(userId);
        await loadRooms();
        await selectRoom(room);
        return room;
      }
    } catch (error) {
      toast.error('Chat konnte nicht gestartet werden');
    }
  };

  // Datei senden
  const sendFile = async (file) => {
    // In einer echten Implementierung würde hier der File-Upload stattfinden
    // Für Demo-Zwecke simulieren wir es
    try {
      toast.success(`Datei "${file.name}" wird gesendet...`);
      await sendMessage(`📎 ${file.name}`, 'file', null, file.name);
    } catch (error) {
      toast.error('Fehler beim Senden der Datei');
    }
  };

  const value = {
    rooms,
    currentRoom,
    messages,
    onlineUsers,
    typingUsers,
    isConnected,
    loading,
    loadRooms,
    selectRoom,
    sendMessage,
    sendTyping,
    sendFile,
    startDirectChat
  };

  return (
    <ChatContext.Provider value={value}>
      {children}
    </ChatContext.Provider>
  );
};
