/**
 * FaceGuardCamera.js
 * Main offline facial recognition + liveness detection component
 */

import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { Camera, useCameraDevices } from 'react-native-vision-camera';
import * as tf from '@tensorflow/tfjs';
import { bundleResourceIO } from '@tensorflow/tfjs-react-native';
import { detectFace, extractEmbedding, matchEmbedding } from './faceUtils';
import { livenessCheck } from './livenessDetector';
import { saveAttendanceRecord } from './offlineStorage';

const MODEL_JSON = require('../models/mobilenet_model.json');
const MODEL_WEIGHTS = require('../models/mobilenet_weights.bin');

export default function FaceGuardCamera({ onSuccess, onFailure, employeeId }) {
  const [isReady, setIsReady] = useState(false);
  const [status, setStatus] = useState('Initializing...');
  const [livenessStep, setLivenessStep] = useState(null);
  const [model, setModel] = useState(null);
  const cameraRef = useRef(null);
  const devices = useCameraDevices();
  const frontCamera = devices.front;

  useEffect(() => {
    initializeModels();
    Camera.requestCameraPermission();
  }, []);

  const initializeModels = async () => {
    try {
      setStatus('Loading AI models...');
      await tf.ready();
      const loadedModel = await tf.loadLayersModel(bundleResourceIO(MODEL_JSON, MODEL_WEIGHTS));
      setModel(loadedModel);
      setIsReady(true);
      setStatus('Ready. Look at the camera.');
    } catch (err) {
      setStatus('Error loading model. Restart app.');
    }
  };

  const runRecognition = async () => {
    if (!cameraRef.current || !model) return;
    setStatus('Detecting face...');
    try {
      const photo = await cameraRef.current.takePhoto({ quality: 0.8 });
      const faceBox = await detectFace(photo.path);
      if (!faceBox) { setStatus('No face detected. Center your face.'); return; }

      setStatus('Liveness check: Please BLINK');
      setLivenessStep('blink');
      const isLive = await livenessCheck(cameraRef, 'blink');
      if (!isLive) { setStatus('Liveness failed. Try again.'); onFailure?.('liveness_failed'); return; }

      setStatus('Verifying identity...');
      const embedding = await extractEmbedding(photo.path, faceBox, model);
      const matchResult = await matchEmbedding(embedding, employeeId);

      if (matchResult.matched && matchResult.confidence > 0.95) {
        await saveAttendanceRecord({ employeeId, timestamp: new Date().toISOString(), confidence: matchResult.confidence });
        setStatus(`Verified! Confidence: ${(matchResult.confidence * 100).toFixed(1)}%`);
        onSuccess?.({ employeeId, confidence: matchResult.confidence });
      } else {
        setStatus('Identity not recognized. Try again.');
        onFailure?.('low_confidence');
      }
    } catch (err) {
      setStatus('Error during recognition. Try again.');
    } finally {
      setLivenessStep(null);
    }
  };

  if (!frontCamera) return <View style={s.container}><Text style={{ color: '#fff' }}>Loading camera...</Text></View>;
  return (
    <View style={s.container}>
      <Camera ref={cameraRef} style={s.camera} device={frontCamera} isActive photo />
      <View style={s.overlay}><View style={s.faceGuide} /></View>
      <View style={s.statusBar}>
        {!isReady && <ActivityIndicator color="#00E5FF" size="small" />}
        <Text style={s.statusText}>{status}</Text>
        {livenessStep && <Text style={s.livenessPrompt}>👁 Please blink slowly</Text>}
      </View>
      <TouchableOpacity style={[s.btn, !isReady && s.disabled]} onPress={runRecognition} disabled={!isReady}>
        <Text style={s.btnText}>Scan Face</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A0A' },
  camera: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center' },
  faceGuide: { width: 220, height: 280, borderRadius: 120, borderWidth: 3, borderColor: '#00E5FF', borderStyle: 'dashed' },
  statusBar: { backgroundColor: 'rgba(0,0,0,0.75)', padding: 16, alignItems: 'center' },
  statusText: { color: '#FFFFFF', fontSize: 15, textAlign: 'center' },
  livenessPrompt: { color: '#00E5FF', fontSize: 18, fontWeight: 'bold', marginTop: 6 },
  btn: { backgroundColor: '#00E5FF', margin: 20, padding: 16, borderRadius: 12, alignItems: 'center' },
  disabled: { backgroundColor: '#444' },
  btnText: { fontSize: 18, fontWeight: 'bold', color: '#000' },
});
