import { Platform } from 'react-native';

export interface VoiceRecorderSession {
  mode: 'media' | 'speech';
  stop: () => Promise<{ blob?: Blob; mimeType?: string; transcript?: string; durationMs: number }>;
  cancel: () => void;
}

function getSpeechRecognitionCtor(): any {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
}

export function detectInAppBrowser(): string | null {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (/Zalo/i.test(ua)) return 'Zalo';
  if (/FBAN|FBAV|Messenger/i.test(ua)) return 'Facebook / Messenger';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/Line\//i.test(ua)) return 'LINE';
  if (/BytedanceWebview|TikTok/i.test(ua)) return 'TikTok';
  return null;
}

export function isVoiceRecordingSupported(): boolean {
  // Always show Mic button on web so users in restricted WebViews (e.g. Zalo) get clear guidance instead of a missing button
  return Platform.OS === 'web' && typeof window !== 'undefined';
}

export function isSpeechSynthesisSupported(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function pickSupportedAudioMimeType(): string {
  const MR = typeof window !== 'undefined' ? (window as any).MediaRecorder : null;
  if (!MR || typeof MR.isTypeSupported !== 'function') return '';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const candidates = isIOS
    ? ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const mime of candidates) {
    try {
      if (MR.isTypeSupported(mime)) return mime;
    } catch {}
  }
  return '';
}

async function acquireMicrophoneStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err: any) {
    const name = String(err?.name || '');
    if (name === 'OverconstrainedError' || name === 'TypeError' || name === 'ConstraintNotSatisfiedError') {
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw err;
  }
}

/**
 * Starts microphone recording (MediaRecorder -> Groq Whisper / Gemini STT),
 * with automatic fallback for older iOS/Android constraints and clear guidance inside Zalo/FB WebViews.
 */
export async function startVoiceRecording(): Promise<VoiceRecorderSession> {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    throw new Error('Trình duyệt hiện tại không hỗ trợ ghi âm.');
  }

  const inApp = detectInAppBrowser();
  const hasGetUserMedia = Boolean(navigator?.mediaDevices?.getUserMedia);
  const hasMediaRecorder = typeof (window as any).MediaRecorder !== 'undefined';

  if (hasGetUserMedia && hasMediaRecorder) {
    let stream: MediaStream;
    try {
      stream = await acquireMicrophoneStream();
    } catch (err: any) {
      const name = String(err?.name || '');
      if (inApp) {
        throw new Error(
          `Trình duyệt trong ${inApp} đang chặn Micro. Hãy bấm dấu ⋯ góc trên → chọn "Mở bằng Safari" (iPhone) hoặc "Mở bằng Chrome" (Android).`
        );
      }
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error(
          'Chưa cấp quyền Micro. Trên Safari bấm biểu tượng AA (hoặc biểu tượng ổ khóa trên Chrome) → bật Cho phép Micro.'
        );
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        throw new Error('Không tìm thấy micro trên thiết bị này.');
      }
      throw new Error('Không thể mở micro. Hãy thử mở bằng Safari / Chrome và cho phép Micro.');
    }

    const MR = (window as any).MediaRecorder;
    const preferredMime = pickSupportedAudioMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = preferredMime ? new MR(stream, { mimeType: preferredMime }) : new MR(stream);
    } catch {
      recorder = new MR(stream);
    }

    const chunks: Blob[] = [];
    const startedAt = Date.now();
    let released = false;

    const releaseStream = () => {
      if (released) return;
      released = true;
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {}
    };

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    // Start without timeslice so iOS Safari (audio/mp4) & Android produce a single intact audio container on stop()
    recorder.start();

    return {
      mode: 'media',
      stop: () =>
        new Promise((resolve, reject) => {
          const durationMs = Date.now() - startedAt;
          const buildResult = () => {
            releaseStream();
            const finalMime = recorder.mimeType || preferredMime || chunks[0]?.type || 'audio/mp4';
            return { blob: new Blob(chunks, { type: finalMime }), mimeType: finalMime, durationMs };
          };

          if (recorder.state === 'inactive') {
            resolve(buildResult());
            return;
          }
          recorder.onstop = () => {
            resolve(buildResult());
          };
          recorder.onerror = () => {
            releaseStream();
            reject(new Error('Ghi âm bị gián đoạn. Vui lòng thử lại.'));
          };
          try {
            recorder.stop();
          } catch {
            releaseStream();
            reject(new Error('Không thể dừng ghi âm.'));
          }
        }),
      cancel: () => {
        try {
          recorder.onstop = null;
          recorder.onerror = null;
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {}
        releaseStream();
      },
    };
  }

  // Fallback: Browser SpeechRecognition
  const SpeechCtor = getSpeechRecognitionCtor();
  if (!SpeechCtor) {
    if (inApp) {
      throw new Error(
        `Bạn đang mở trong ${inApp} nên bị chặn Micro. Hãy bấm ⋯ góc trên → chọn "Mở bằng Safari" hoặc "Mở bằng Chrome" để dùng giọng nói.`
      );
    }
    throw new Error('Trình duyệt hiện tại chưa hỗ trợ Micro. Hãy mở bằng Safari hoặc Chrome bản mới nhất.');
  }

  const recognition = new SpeechCtor();
  recognition.lang = 'vi-VN';
  recognition.interimResults = false;
  recognition.continuous = true;
  const startedAt = Date.now();
  let collected = '';
  let finished = false;
  let resolver: ((v: { transcript: string; durationMs: number }) => void) | null = null;
  let rejecter: ((e: Error) => void) | null = null;

  recognition.onresult = (event: any) => {
    const parts: string[] = [];
    for (let i = 0; i < event.results.length; i++) {
      const t = event.results[i]?.[0]?.transcript;
      if (t) parts.push(String(t).trim());
    }
    collected = parts.join(' ').trim();
  };

  recognition.onerror = (ev: any) => {
    finished = true;
    const msg =
      ev?.error === 'not-allowed'
        ? inApp
          ? `Trình duyệt trong ${inApp} đang chặn Micro. Hãy bấm ⋯ → Mở bằng Safari / Chrome.`
          : 'Chưa cấp quyền Micro cho trình duyệt.'
        : 'Không thể nhận diện giọng nói trên trình duyệt.';
    if (rejecter) {
      rejecter(new Error(msg));
      rejecter = null;
      resolver = null;
    }
  };

  recognition.onend = () => {
    finished = true;
    if (resolver) {
      resolver({ transcript: collected, durationMs: Date.now() - startedAt });
      resolver = null;
      rejecter = null;
    }
  };

  recognition.start();

  return {
    mode: 'speech',
    stop: () =>
      new Promise((resolve, reject) => {
        if (finished) {
          resolve({ transcript: collected, durationMs: Date.now() - startedAt });
          return;
        }
        resolver = resolve;
        rejecter = reject;
        try {
          recognition.stop();
        } catch {
          resolve({ transcript: collected, durationMs: Date.now() - startedAt });
        }
      }),
    cancel: () => {
      resolver = null;
      rejecter = null;
      try {
        recognition.abort();
      } catch {}
    },
  };
}

/**
 * Unlocks iOS Safari speechSynthesis during a direct user tap gesture.
 */
export function primeSpeechSynthesis() {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.getVoices();
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
  } catch {}
}

export function stopSpeaking() {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {}
}

export function cleanTextForSpeech(raw: string): string {
  return String(raw || '')
    .replace(/🌐\s*Nguồn tra cứu:[\s\S]*$/i, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>~]/g, '')
    .replace(/(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})/g, '$1 đến $2')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}✓✅⚠️]/gu, '')
    .replace(/\n+/g, '. ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function pickVietnameseVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  const viVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('vi'));
  if (viVoices.length === 0) return null;
  const preferred = viVoices.find((v) => /linh|hoaimy|google|natural|enhanced/i.test(v.name));
  return preferred || viVoices[0];
}

export function speakVietnamese(
  rawText: string,
  callbacks?: { onStart?: () => void; onEnd?: () => void; onError?: () => void }
): boolean {
  if (!isSpeechSynthesisSupported()) return false;
  const clean = cleanTextForSpeech(rawText);
  if (!clean) return false;

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = 'vi-VN';
    utterance.rate = 1.02;
    utterance.pitch = 1.0;

    const voice = pickVietnameseVoice();
    if (voice) utterance.voice = voice;

    utterance.onstart = () => callbacks?.onStart?.();
    utterance.onend = () => callbacks?.onEnd?.();
    utterance.onerror = () => callbacks?.onError?.();

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    callbacks?.onError?.();
    return false;
  }
}
