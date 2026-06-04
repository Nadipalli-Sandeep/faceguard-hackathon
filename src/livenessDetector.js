/**
 * livenessDetector.js
 * Anti-spoofing via Eye Aspect Ratio (EAR) blink detection + smile detection
 */
import { detectFace } from './faceUtils';

const EAR_THRESHOLD = 0.2;     // Below this = eye closed
const BLINK_FRAMES = 3;         // Consecutive frames eye must be closed
const LIVENESS_TIMEOUT = 5000;  // 5 seconds to complete liveness

/**
 * Eye Aspect Ratio from 6 landmark points
 * EAR = (|p2-p6| + |p3-p5|) / (2 * |p1-p4|)
 */
function computeEAR(eyeLandmarks) {
  const [p1, p2, p3, p4, p5, p6] = eyeLandmarks;
  const A = dist(p2, p6);
  const B = dist(p3, p5);
  const C = dist(p1, p4);
  return (A + B) / (2.0 * C);
}

function dist([x1, y1], [x2, y2]) {
  return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
}

/**
 * Run liveness check — waits for a real blink (EAR drops then recovers)
 * @param {ref} cameraRef - React ref to camera
 * @param {'blink' | 'smile'} challenge
 * @returns {Promise<boolean>}
 */
export async function livenessCheck(cameraRef, challenge = 'blink') {
  return new Promise((resolve) => {
    let closedCount = 0;
    let blinkDetected = false;
    const startTime = Date.now();

    const interval = setInterval(async () => {
      if (Date.now() - startTime > LIVENESS_TIMEOUT) {
        clearInterval(interval);
        return resolve(false);
      }
      if (blinkDetected) {
        clearInterval(interval);
        return resolve(true);
      }

      try {
        const photo = await cameraRef.current.takePhoto({ quality: 0.5 });
        const face = await detectFace(photo.path);
        if (!face || !face.landmarks) return;

        if (challenge === 'blink') {
          // landmarks[1] = left eye, landmarks[0] = right eye (simplified)
          const leftEye = face.landmarks.slice(0, 6);
          const rightEye = face.landmarks.slice(6, 12);
          const ear = (computeEAR(leftEye) + computeEAR(rightEye)) / 2;

          if (ear < EAR_THRESHOLD) {
            closedCount++;
          } else if (closedCount >= BLINK_FRAMES) {
            blinkDetected = true;
          } else {
            closedCount = 0;
          }
        }

        if (challenge === 'smile') {
          // Simplified: check if mouth corners are above chin midpoint
          const mouthWidth = dist(face.landmarks[3], face.landmarks[4]);
          const faceWidth = dist(face.landmarks[0], face.landmarks[1]);
          if (mouthWidth / faceWidth > 0.45) blinkDetected = true;
        }
      } catch (e) {
        // Frame capture failure — continue
      }
    }, 200);
  });
}
