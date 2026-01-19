import express from 'express';
import db from '../utils/initDatabase.js';
import { verifyToken } from '../middleware/auth.js';

const router = express.Router();

// GET /api/progress - Gesamtfortschritt des Benutzers
router.get('/', verifyToken, (req, res) => {
  try {
    // Allgemeine Statistiken
    const stats = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM enrollments WHERE user_id = ?) as total_courses,
        (SELECT COUNT(*) FROM video_progress WHERE user_id = ?) as videos_started,
        (SELECT COUNT(*) FROM video_progress WHERE user_id = ? AND is_completed = 1) as videos_completed,
        (SELECT SUM(watched_seconds) FROM video_progress WHERE user_id = ?) as total_watch_time,
        (SELECT COUNT(*) FROM quiz_results WHERE user_id = ?) as quizzes_completed,
        (SELECT AVG(score * 100.0 / max_score) FROM quiz_results WHERE user_id = ?) as avg_quiz_score
    `).get(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);

    // Kürzlich angesehene Videos
    const recentVideos = db.prepare(`
      SELECT
        v.id, v.title, v.youtube_id, v.duration,
        c.title as course_title,
        vp.watched_seconds, vp.is_completed, vp.last_watched
      FROM video_progress vp
      JOIN videos v ON vp.video_id = v.id
      JOIN courses c ON v.course_id = c.id
      WHERE vp.user_id = ?
      ORDER BY vp.last_watched DESC
      LIMIT 5
    `).all(req.user.id);

    // Fortschritt pro Kurs
    const courseProgress = db.prepare(`
      SELECT
        c.id, c.title, c.thumbnail,
        COUNT(v.id) as total_videos,
        SUM(CASE WHEN vp.is_completed = 1 THEN 1 ELSE 0 END) as completed_videos,
        SUM(COALESCE(vp.watched_seconds, 0)) as watched_seconds,
        SUM(v.duration) as total_duration
      FROM enrollments e
      JOIN courses c ON e.course_id = c.id
      LEFT JOIN videos v ON v.course_id = c.id AND v.is_published = 1
      LEFT JOIN video_progress vp ON vp.video_id = v.id AND vp.user_id = ?
      WHERE e.user_id = ?
      GROUP BY c.id
    `).all(req.user.id, req.user.id);

    courseProgress.forEach(course => {
      course.progress_percent = course.total_videos > 0
        ? Math.round((course.completed_videos / course.total_videos) * 100)
        : 0;
    });

    res.json({
      stats: {
        ...stats,
        total_watch_time_formatted: formatDuration(stats.total_watch_time || 0),
        avg_quiz_score: stats.avg_quiz_score ? Math.round(stats.avg_quiz_score) : null
      },
      recentVideos,
      courseProgress
    });
  } catch (error) {
    console.error('Get Progress Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen des Fortschritts' });
  }
});

// GET /api/progress/video/:videoId - Fortschritt für ein Video
router.get('/video/:videoId', verifyToken, (req, res) => {
  try {
    const progress = db.prepare(`
      SELECT * FROM video_progress
      WHERE user_id = ? AND video_id = ?
    `).get(req.user.id, req.params.videoId);

    res.json(progress || { watched_seconds: 0, is_completed: false });
  } catch (error) {
    console.error('Get Video Progress Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen des Video-Fortschritts' });
  }
});

// POST /api/progress/video/:videoId - Video-Fortschritt speichern
router.post('/video/:videoId', verifyToken, (req, res) => {
  try {
    const { watched_seconds, total_seconds } = req.body;
    const videoId = req.params.videoId;

    // Video prüfen
    const video = db.prepare('SELECT id, duration FROM videos WHERE id = ?').get(videoId);
    if (!video) {
      return res.status(404).json({ error: 'Video nicht gefunden' });
    }

    // Ist das Video fertig geschaut? (90% als Schwelle)
    const is_completed = total_seconds > 0 && watched_seconds >= total_seconds * 0.9;

    // Upsert
    db.prepare(`
      INSERT INTO video_progress (user_id, video_id, watched_seconds, total_seconds, is_completed, last_watched)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, video_id) DO UPDATE SET
        watched_seconds = MAX(watched_seconds, excluded.watched_seconds),
        total_seconds = excluded.total_seconds,
        is_completed = CASE WHEN excluded.is_completed = 1 THEN 1 ELSE is_completed END,
        last_watched = CURRENT_TIMESTAMP
    `).run(req.user.id, videoId, watched_seconds, total_seconds || video.duration, is_completed ? 1 : 0);

    res.json({
      message: 'Fortschritt gespeichert',
      watched_seconds,
      is_completed
    });
  } catch (error) {
    console.error('Save Progress Error:', error);
    res.status(500).json({ error: 'Fehler beim Speichern des Fortschritts' });
  }
});

// POST /api/progress/video/:videoId/complete - Video als abgeschlossen markieren
router.post('/video/:videoId/complete', verifyToken, (req, res) => {
  try {
    const videoId = req.params.videoId;

    const video = db.prepare('SELECT id, duration FROM videos WHERE id = ?').get(videoId);
    if (!video) {
      return res.status(404).json({ error: 'Video nicht gefunden' });
    }

    db.prepare(`
      INSERT INTO video_progress (user_id, video_id, watched_seconds, total_seconds, is_completed, last_watched)
      VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, video_id) DO UPDATE SET
        is_completed = 1,
        last_watched = CURRENT_TIMESTAMP
    `).run(req.user.id, videoId, video.duration, video.duration);

    res.json({ message: 'Video als abgeschlossen markiert' });
  } catch (error) {
    console.error('Complete Video Error:', error);
    res.status(500).json({ error: 'Fehler beim Markieren' });
  }
});

// GET /api/progress/course/:courseId - Fortschritt für einen Kurs
router.get('/course/:courseId', verifyToken, (req, res) => {
  try {
    const courseId = req.params.courseId;

    const videos = db.prepare(`
      SELECT
        v.id, v.title, v.order_index, v.duration,
        COALESCE(vp.watched_seconds, 0) as watched_seconds,
        COALESCE(vp.is_completed, 0) as is_completed
      FROM videos v
      LEFT JOIN video_progress vp ON vp.video_id = v.id AND vp.user_id = ?
      WHERE v.course_id = ? AND v.is_published = 1
      ORDER BY v.order_index
    `).all(req.user.id, courseId);

    const totalVideos = videos.length;
    const completedVideos = videos.filter(v => v.is_completed).length;
    const totalDuration = videos.reduce((sum, v) => sum + v.duration, 0);
    const watchedDuration = videos.reduce((sum, v) => sum + v.watched_seconds, 0);

    res.json({
      videos,
      summary: {
        total_videos: totalVideos,
        completed_videos: completedVideos,
        progress_percent: totalVideos > 0 ? Math.round((completedVideos / totalVideos) * 100) : 0,
        total_duration: totalDuration,
        watched_duration: watchedDuration
      }
    });
  } catch (error) {
    console.error('Get Course Progress Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen des Kurs-Fortschritts' });
  }
});

// Hilfsfunktion: Sekunden in lesbares Format
function formatDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

export default router;
