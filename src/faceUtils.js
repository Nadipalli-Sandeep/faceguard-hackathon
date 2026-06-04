/**
 * faceUtils.js
 * Face detection, embedding extraction, and matching utilities
 */
import * as tf from '@tensorflow/tfjs';
import RNFS from 'react-native-fs';
import SQLite from 'react-native-sqlite-storage';
import CryptoJS from 'crypto-js';

const DB_KEY = 'FaceGuard_AES256_SecretKey_v1';

// Initialize SQLite DB
const db = SQLite.openDatabase({ name: 'faceguard.db', location: 'default' });
db.executeSql(`CREATE TABLE IF NOT EXISTS embeddings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id TEXT NOT NULL,
  embedding_encrypted TEXT NOT NULL,
  created_at TEXT NOT NULL
)`);

/**
 * Detect face bounding box using BlazeFace TFLite
 */
export async function detectFace(imagePath) {
  try {
    const imageData = await loadImageAsTensor(imagePath);
    // BlazeFace expects [1, H, W, 3] float32 tensor
    const predictions = await blazeFaceModel.estimateFaces(imageData, false);
    if (!predictions || predictions.length === 0) return null;
    const face = predictions[0];
    return {
      x: face.topLeft[0], y: face.topLeft[1],
      w: face.bottomRight[0] - face.topLeft[0],
      h: face.bottomRight[1] - face.topLeft[1],
      landmarks: face.landmarks,
    };
  } catch (e) {
    console.error('detectFace error:', e);
    return null;
  }
}

/**
 * Extract 128-dim embedding from face crop using MobileNetV3
 */
export async function extractEmbedding(imagePath, faceBox, model) {
  const tensor = await loadImageAsTensor(imagePath, faceBox, [112, 112]);
  const embedding = model.predict(tensor);
  const embeddingArray = await embedding.data();
  tf.dispose([tensor, embedding]);
  // L2 normalize
  const norm = Math.sqrt(embeddingArray.reduce((s, v) => s + v * v, 0));
  return Array.from(embeddingArray).map(v => v / norm);
}

/**
 * Load image, optionally crop to faceBox, resize to targetSize
 */
async function loadImageAsTensor(imagePath, faceBox = null, targetSize = [224, 224]) {
  // In production: use react-native-fast-image or sharp for cropping
  // This is a simplified placeholder
  const base64 = await RNFS.readFile(imagePath, 'base64');
  const tensor = tf.tensor3d(base64ToRGB(base64, targetSize), [...targetSize, 3], 'float32');
  return tensor.expandDims(0).div(255.0);
}

function base64ToRGB(base64, [w, h]) {
  // Placeholder: real implementation uses native module for pixel extraction
  return new Float32Array(w * h * 3).fill(0.5);
}

/**
 * Compare embedding against stored employee embedding using cosine similarity
 */
export async function matchEmbedding(embedding, employeeId) {
  return new Promise((resolve, reject) => {
    db.executeSql(
      'SELECT embedding_encrypted FROM embeddings WHERE employee_id = ? LIMIT 1',
      [employeeId],
      (_, results) => {
        if (results.rows.length === 0) return resolve({ matched: false, confidence: 0 });
        const encrypted = results.rows.item(0).embedding_encrypted;
        const decrypted = CryptoJS.AES.decrypt(encrypted, DB_KEY).toString(CryptoJS.enc.Utf8);
        const storedEmbedding = JSON.parse(decrypted);
        const confidence = cosineSimilarity(embedding, storedEmbedding);
        const hash = CryptoJS.SHA256(JSON.stringify(embedding)).toString();
        resolve({ matched: confidence > 0.92, confidence, hash });
      },
      (_, err) => reject(err)
    );
  });
}

function cosineSimilarity(a, b) {
  const dot = a.reduce((s, v, i) => s + v * b[i], 0);
  const normA = Math.sqrt(a.reduce((s, v) => s + v * v, 0));
  const normB = Math.sqrt(b.reduce((s, v) => s + v * v, 0));
  return dot / (normA * normB);
}

/**
 * Register a new employee embedding (enrollment phase)
 */
export async function registerEmbedding(employeeId, embedding) {
  const encrypted = CryptoJS.AES.encrypt(JSON.stringify(embedding), DB_KEY).toString();
  return new Promise((resolve, reject) => {
    db.executeSql(
      'INSERT INTO embeddings (employee_id, embedding_encrypted, created_at) VALUES (?, ?, ?)',
      [employeeId, encrypted, new Date().toISOString()],
      () => resolve(true),
      (_, err) => reject(err)
    );
  });
}
