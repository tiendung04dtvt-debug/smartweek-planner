import { metric } from "@vercel/functions";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

const FACT_KEY_LABELS: Record<string, string> = {
  name: "Tên",
  full_name: "Họ tên",
  user_name: "Tên",
  role: "Nghề nghiệp / Vai trò",
  occupation: "Nghề nghiệp",
  user_occupation: "Nghề nghiệp",
  student_year: "Sinh viên",
  major: "Chuyên ngành",
  school: "Trường học",
  university: "Trường học",
  study_preference: "Thói quen học tập",
  work_preference: "Thói quen làm việc",
  preferred_time: "Khung giờ ưa thích",
  goal: "Mục tiêu",
  habit: "Thói quen",
  hobby: "Sở thích",
  note: "Ghi chú",
};

export function labelForFactKey(factKey: string): string {
  const clean = (factKey || "").trim().toLowerCase();
  if (FACT_KEY_LABELS[clean]) return FACT_KEY_LABELS[clean];
  return (
    clean
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase()) || "Ghi nhớ"
  );
}

/**
 * Ensures history starts with a user turn and alternates user/assistant cleanly for Gemini API.
 */
function normalizeHistory(history: ChatTurn[]): ChatTurn[] {
  const cleaned: ChatTurn[] = [];
  for (const h of history.slice(-8)) {
    const role: "user" | "assistant" = h.role === "assistant" ? "assistant" : "user";
    const content = String(h.content || "").trim();
    if (!content) continue;
    if (cleaned.length === 0 && role !== "user") continue;
    if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === role) {
      cleaned[cleaned.length - 1].content += `\n${content}`;
    } else {
      cleaned.push({ role, content });
    }
  }
  if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === "user") {
    cleaned.pop();
  }
  return cleaned;
}

export async function callLLM(systemInstruction: string, userMessage: string, rawHistory: ChatTurn[]) {
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const geminiModel = (process.env.GEMINI_MODEL || "gemini-flash-lite-latest").trim();
  const groqKey = (process.env.GROQ_API_KEY || "").trim();

  const history = normalizeHistory(rawHistory);
  const errors: string[] = [];
  const startedAt = performance.now();

  if (geminiKey) {
    const models = Array.from(
      new Set([geminiModel, "gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-latest"])
    );
    for (const model of models) {
      try {
        const contents = [
          ...history.map((h) => ({
            role: h.role === "assistant" ? "model" : "user",
            parts: [{ text: h.content }],
          })),
          { role: "user", parts: [{ text: userMessage }] },
        ];
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(15_000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents,
              generationConfig: {
                temperature: 0.4,
                responseMimeType: "application/json",
              },
            }),
          }
        );
        if (resp.ok) {
          const data: any = await resp.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) {
            metric("ai.llm.requests", 1, { provider: "gemini", outcome: "success" });
            metric("ai.llm.duration_ms", performance.now() - startedAt, { provider: "gemini", outcome: "success" });
            return { text, provider: "gemini", model };
          }
        } else {
          errors.push(`Gemini(${model}): ${resp.status}`);
        }
      } catch (e: any) {
        errors.push(`Gemini(${model}): ${e?.name === "TimeoutError" ? "timeout" : e?.message || "err"}`);
      }
    }
  }

  if (groqKey) {
    const groqModels = ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
    for (const gModel of groqModels) {
      try {
        const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${groqKey}`,
          },
          signal: AbortSignal.timeout(12_000),
          body: JSON.stringify({
            model: gModel,
            temperature: 0.4,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: systemInstruction },
              ...history.map((h) => ({
                role: h.role === "assistant" ? "assistant" : "user",
                content: h.content,
              })),
              { role: "user", content: userMessage },
            ],
          }),
        });
        if (resp.ok) {
          const data: any = await resp.json();
          const text = data?.choices?.[0]?.message?.content;
          if (text) {
            metric("ai.llm.requests", 1, { provider: "groq", outcome: "success" });
            metric("ai.llm.duration_ms", performance.now() - startedAt, { provider: "groq", outcome: "success" });
            return { text, provider: "groq", model: gModel };
          }
        } else {
          errors.push(`Groq(${gModel}): ${resp.status}`);
        }
      } catch (e: any) {
        errors.push(`Groq(${gModel}): ${e?.name === "TimeoutError" ? "timeout" : e?.message || "err"}`);
      }
    }
  }

  metric("ai.llm.requests", 1, { provider: "none", outcome: "error" });
  metric("ai.llm.duration_ms", performance.now() - startedAt, { provider: "none", outcome: "error" });
  throw new Error(errors.join("; ") || "NO_LLM_CONFIGURED");
}

function cleanSearchQuery(raw: string): string {
  return String(raw || "")
    .replace(/^(bạn\s+biết|cho\s+(tôi|mình)\s+(biết|hỏi)|hỏi\s+chút|kể\s+về|tra\s+cứu|tìm\s+kiếm)\s+/i, "")
    .replace(/\b(không|kh|ko|k|nhỉ|à|ạ|vậy|thế|ơi|nhé|nha)\b\??\s*$/gi, "")
    .replace(/[?!.]+$/g, "")
    .trim();
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchLiveWebResults(rawQuery: string): Promise<Array<{ title: string; snippet: string; source: string; date?: string }>> {
  const query = cleanSearchQuery(rawQuery) || rawQuery.trim();
  if (!query) return [];

  const results: Array<{ title: string; snippet: string; source: string; date?: string }> = [];

  const [newsRes, wikiRes] = await Promise.allSettled([
    fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=vi&gl=VN&ceid=VN:vi`,
      { signal: AbortSignal.timeout(6_000) }
    ).then((r) => (r.ok ? r.text() : "")),
    fetch(
      `https://vi.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&utf8=1&srlimit=3`,
      {
        headers: { "User-Agent": "SmartWeekBot/1.0 (https://smartweek-vn.vercel.app)" },
        signal: AbortSignal.timeout(5_000),
      }
    ).then((r) => (r.ok ? r.json() : null)),
  ]);

  if (newsRes.status === "fulfilled" && newsRes.value) {
    const xml = newsRes.value;
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6);
    for (const m of items) {
      const block = m[1];
      const titleM = block.match(/<title>([\s\S]*?)<\/title>/);
      const pubM = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      const srcM = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);
      const title = titleM ? decodeXmlEntities(titleM[1]) : "";
      const source = srcM ? decodeXmlEntities(srcM[1]) : "Google News";
      const date = pubM ? decodeXmlEntities(pubM[1]) : "";
      if (title) {
        results.push({ title, snippet: title, source, date });
      }
    }
  }

  if (wikiRes.status === "fulfilled" && Array.isArray(wikiRes.value?.query?.search)) {
    for (const w of wikiRes.value.query.search.slice(0, 2)) {
      const title = String(w?.title || "").trim();
      const snippet = decodeXmlEntities(String(w?.snippet || ""));
      if (title && snippet) {
        results.push({ title, snippet, source: "Wikipedia Tiếng Việt" });
      }
    }
  }

  return results;
}

export async function callLLMWithWebSearch(
  systemInstruction: string,
  userMessage: string,
  rawHistory: ChatTurn[]
): Promise<{ text: string; sources: Array<{ title: string; url: string }>; provider: string; model: string }> {
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const history = normalizeHistory(rawHistory);
  const errors: string[] = [];
  const startedAt = performance.now();

  // 1. Try Gemini native Google Search Grounding first (fast 8s cap)
  if (geminiKey) {
    const models = ["gemini-flash-lite-latest", "gemini-flash-latest"];
    for (const model of models) {
      try {
        const contents = [
          ...history.map((h) => ({
            role: h.role === "assistant" ? "model" : "user",
            parts: [{ text: h.content }],
          })),
          { role: "user", parts: [{ text: userMessage }] },
        ];
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(8_000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents,
              tools: [{ google_search: {} }],
              generationConfig: {
                temperature: 0.3,
              },
            }),
          }
        );

        if (resp.ok) {
          const data: any = await resp.json();
          const cand = data?.candidates?.[0];
          const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
          const text = parts
            .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
            .filter(Boolean)
            .join("\n")
            .trim();

          const chunks = Array.isArray(cand?.groundingMetadata?.groundingChunks)
            ? cand.groundingMetadata.groundingChunks
            : [];
          const seen = new Set<string>();
          const sources: Array<{ title: string; url: string }> = [];
          for (const ch of chunks) {
            const url = String(ch?.web?.uri || "").trim();
            const title = String(ch?.web?.title || "").trim();
            if (title && url && !seen.has(title.toLowerCase())) {
              seen.add(title.toLowerCase());
              sources.push({ title, url });
              if (sources.length >= 3) break;
            }
          }

          if (text && sources.length > 0) {
            metric("ai.web_search.requests", 1, { provider: "gemini-grounding", outcome: "success" });
            metric("ai.web_search.duration_ms", performance.now() - startedAt, { provider: "gemini-grounding", outcome: "success" });
            return { text, sources, provider: "gemini-search", model };
          }
        } else {
          errors.push(`GeminiSearch(${model}): ${resp.status}`);
        }
      } catch (e: any) {
        errors.push(`GeminiSearch(${model}): ${e?.name === "TimeoutError" ? "timeout" : e?.message || "err"}`);
      }
    }
  }

  // 2. Guaranteed Real-Time Web Search Fallback: Google News VN RSS + Wikipedia VN -> Synthesize via callLLM
  const webResults = await fetchLiveWebResults(userMessage);
  if (webResults.length > 0) {
    const contextLines = webResults
      .map((r, i) => `${i + 1}. [${r.source}${r.date ? ` - ${r.date}` : ""}] ${r.title}${r.snippet !== r.title ? `: ${r.snippet}` : ""}`)
      .join("\n");

    const synthPrompt = `${systemInstruction}

Dưới đây là kết quả tìm kiếm tin tức & thông tin thực tế MỚI NHẤT từ Internet vừa tra cứu được:
${contextLines}

CHỈ trả về JSON hợp lệ theo mẫu:
{ "message": "Câu trả lời tiếng Việt ngắn gọn, rõ ràng, tổng hợp chính xác từ kết quả tìm kiếm ở trên (nêu rõ thời điểm/ngữ cảnh nếu có tin mới)." }`;

    const llmRes = await callLLM(synthPrompt, userMessage, history);
    let reply = llmRes.text;
    try {
      const cleaned = llmRes.text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      const parsed = JSON.parse(cleaned);
      if (parsed?.message) reply = String(parsed.message);
    } catch {}

    const seenSrc = new Set<string>();
    const sources: Array<{ title: string; url: string }> = [];
    for (const r of webResults) {
      if (r.source && !seenSrc.has(r.source.toLowerCase())) {
        seenSrc.add(r.source.toLowerCase());
        sources.push({ title: r.source, url: "" });
        if (sources.length >= 3) break;
      }
    }

    metric("ai.web_search.requests", 1, { provider: "google-news-rss", outcome: "success" });
    metric("ai.web_search.duration_ms", performance.now() - startedAt, { provider: "google-news-rss", outcome: "success" });
    return { text: reply.trim(), sources, provider: `web-search+${llmRes.provider}`, model: llmRes.model };
  }

  metric("ai.web_search.requests", 1, { provider: "none", outcome: "error" });
  metric("ai.web_search.duration_ms", performance.now() - startedAt, { provider: "none", outcome: "error" });
  throw new Error(errors.join("; ") || "WEB_SEARCH_FAILED");
}

function normalizeAudioMime(rawMime: string): { mimeType: string; ext: string } {
  const base = (rawMime || "audio/webm").split(";")[0].trim().toLowerCase();
  if (base === "audio/mp4" || base === "audio/x-m4a" || base === "audio/m4a" || base === "audio/aac") {
    return { mimeType: "audio/mp4", ext: "m4a" };
  }
  if (base === "audio/ogg") return { mimeType: "audio/ogg", ext: "ogg" };
  if (base === "audio/wav" || base === "audio/x-wav") return { mimeType: "audio/wav", ext: "wav" };
  if (base === "audio/mpeg" || base === "audio/mp3") return { mimeType: "audio/mpeg", ext: "mp3" };
  return { mimeType: "audio/webm", ext: "webm" };
}

const WHISPER_SILENCE_HALLUCINATION_RE =
  /(hãy\s+subscribe|đăng\s*ký\s*kênh|ghiền\s*mì\s*gõ|la\s*la\s*school|không\s+bỏ\s+lỡ\s+những\s+video|cảm\s*ơn\s*(các\s*bạn\s*)?(đã\s*)?(xem|theo\s*dõi)\s*(video|kênh)|hẹn\s*gặp\s*lại\s*các\s*bạn\s*trong\s*những\s*video|thanks?\s+for\s+watching|subtitles?\s+by|^[\s.,!?…-]+$)/i;

function extractCleanWhisperText(data: any): string {
  const segments = Array.isArray(data?.segments) ? data.segments : [];
  if (segments.length > 0) {
    const kept = segments.filter((seg: any) => {
      const noSpeech = Number(seg?.no_speech_prob ?? 0);
      const avgLogprob = Number(seg?.avg_logprob ?? 0);
      const segText = String(seg?.text || "").trim();
      if (!segText) return false;
      if (noSpeech >= 0.8) return false;
      if (noSpeech >= 0.65 && avgLogprob < -1.2) return false;
      if (WHISPER_SILENCE_HALLUCINATION_RE.test(segText)) return false;
      return true;
    });
    const joined = kept.map((s: any) => String(s?.text || "").trim()).join(" ").trim();
    return WHISPER_SILENCE_HALLUCINATION_RE.test(joined) ? "" : joined;
  }
  const raw = String(data?.text || "").trim();
  return WHISPER_SILENCE_HALLUCINATION_RE.test(raw) ? "" : raw;
}

export async function transcribeAudio(
  audioBytes: Uint8Array,
  rawMimeType: string
): Promise<{ text: string; provider: string; model: string }> {
  const groqKey = (process.env.GROQ_API_KEY || "").trim();
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const { mimeType, ext } = normalizeAudioMime(rawMimeType);
  const errors: string[] = [];
  const startedAt = performance.now();

  if (groqKey) {
    const whisperModels = ["whisper-large-v3-turbo", "whisper-large-v3"];
    for (const model of whisperModels) {
      try {
        const form = new FormData();
        const fileBlob = new Blob([Buffer.from(audioBytes)], { type: mimeType });
        form.append("file", fileBlob, `voice.${ext}`);
        form.append("model", model);
        form.append("language", "vi");
        form.append("response_format", "verbose_json");
        form.append("temperature", "0");
        form.append(
          "prompt",
          "SmartWeek trợ lý lịch tuần: thêm lịch học, họp nhóm, công việc, nhắc lịch, phòng học, giờ Việt Nam."
        );

        const resp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
          method: "POST",
          headers: { Authorization: `Bearer ${groqKey}` },
          signal: AbortSignal.timeout(15_000),
          body: form,
        });

        if (resp.ok) {
          const data: any = await resp.json();
          const text = extractCleanWhisperText(data);
          metric("ai.stt.requests", 1, { provider: "groq", outcome: "success" });
          metric("ai.stt.duration_ms", performance.now() - startedAt, { provider: "groq", outcome: "success" });
          return { text, provider: "groq", model };
        }
        errors.push(`GroqSTT(${model}): ${resp.status}`);
      } catch (e: any) {
        errors.push(`GroqSTT(${model}): ${e?.name === "TimeoutError" ? "timeout" : e?.message || "err"}`);
      }
    }
  }

  if (geminiKey) {
    const geminiModels = ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
    const base64Audio = Buffer.from(audioBytes).toString("base64");
    for (const model of geminiModels) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(15_000),
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      text: "Chuyển chính xác lời nói tiếng Việt trong đoạn ghi âm sau thành văn bản thuần túy, giữ nguyên ngày giờ/tên phòng. Nếu chỉ có im lặng hoặc không nghe rõ giọng nói, trả về chuỗi rỗng. Không thêm giải thích.",
                    },
                    {
                      inlineData: {
                        mimeType,
                        data: base64Audio,
                      },
                    },
                  ],
                },
              ],
              generationConfig: { temperature: 0 },
            }),
          }
        );

        if (resp.ok) {
          const data: any = await resp.json();
          const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
          metric("ai.stt.requests", 1, { provider: "gemini", outcome: "success" });
          metric("ai.stt.duration_ms", performance.now() - startedAt, { provider: "gemini", outcome: "success" });
          return { text, provider: "gemini", model };
        }
        errors.push(`GeminiSTT(${model}): ${resp.status}`);
      } catch (e: any) {
        errors.push(`GeminiSTT(${model}): ${e?.name === "TimeoutError" ? "timeout" : e?.message || "err"}`);
      }
    }
  }

  metric("ai.stt.requests", 1, { provider: "none", outcome: "error" });
  metric("ai.stt.duration_ms", performance.now() - startedAt, { provider: "none", outcome: "error" });
  throw new Error(errors.join("; ") || "NO_STT_CONFIGURED");
}

/**
 * High-intelligence multimodal JSON generator for Smart Schedule Import & Auto-Planning.
 * Supports images (timetable photos/screenshots) and PDFs via Gemini Flash Vision,
 * and falls back to Groq's 120B reasoning model for text/Excel/ICS/CSV inputs.
 */
export async function callSmartMultimodalLLM(params: {
  systemInstruction: string;
  userPrompt: string;
  inlineFile?: { mimeType: string; bytes: Uint8Array } | null;
}): Promise<{ text: string; provider: string; model: string }> {
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const groqKey = (process.env.GROQ_API_KEY || "").trim();
  const errors: string[] = [];
  const startedAt = performance.now();

  if (geminiKey) {
    // Use full Gemini Flash Vision FIRST for Images/PDFs (sharpest dense table/digit OCR);
    // use fast Flash Lite FIRST for pure text/ICS/Excel inputs.
    const models = params.inlineFile
      ? [
          "gemini-flash-latest",
          "gemini-flash-lite-latest",
          "gemini-3.5-flash-lite",
          "gemini-3.1-flash-lite",
        ]
      : [
          "gemini-flash-lite-latest",
          "gemini-3.5-flash-lite",
          "gemini-3.1-flash-lite",
          "gemini-flash-latest",
        ];
    const parts: any[] = [{ text: params.userPrompt }];
    if (params.inlineFile) {
      parts.push({
        inlineData: {
          mimeType: params.inlineFile.mimeType,
          data: Buffer.from(params.inlineFile.bytes).toString("base64"),
        },
      });
    }

    for (const model of models) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(params.inlineFile ? 28_000 : 18_000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: params.systemInstruction }] },
              contents: [{ role: "user", parts }],
              generationConfig: {
                temperature: params.inlineFile ? 0.1 : 0.15,
                responseMimeType: "application/json",
              },
            }),
          }
        );
        if (resp.ok) {
          const data: any = await resp.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) {
            metric("ai.import.llm", 1, { provider: "gemini", outcome: "success" });
            metric("ai.import.llm_duration_ms", performance.now() - startedAt, {
              provider: "gemini",
              outcome: "success",
            });
            return { text, provider: "gemini", model };
          }
        } else {
          errors.push(`GeminiImport(${model}): ${resp.status}`);
        }
      } catch (e: any) {
        errors.push(`GeminiImport(${model}): ${e?.name === "TimeoutError" ? "timeout" : e?.message || "err"}`);
      }
    }
  }

  // Text/Excel/ICS/CSV fallback: Groq 120B reasoning model
  if (groqKey && !params.inlineFile) {
    const groqModels = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
    for (const gModel of groqModels) {
      try {
        const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${groqKey}`,
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            model: gModel,
            temperature: 0.25,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: params.systemInstruction },
              { role: "user", content: params.userPrompt },
            ],
          }),
        });
        if (resp.ok) {
          const data: any = await resp.json();
          const text = data?.choices?.[0]?.message?.content;
          if (text) {
            metric("ai.import.llm", 1, { provider: "groq", outcome: "success" });
            metric("ai.import.llm_duration_ms", performance.now() - startedAt, {
              provider: "groq",
              outcome: "success",
            });
            return { text, provider: "groq", model: gModel };
          }
        } else {
          errors.push(`GroqImport(${gModel}): ${resp.status}`);
        }
      } catch (e: any) {
        errors.push(`GroqImport(${gModel}): ${e?.name === "TimeoutError" ? "timeout" : e?.message || "err"}`);
      }
    }
  }

  metric("ai.import.llm", 1, { provider: "none", outcome: "error" });
  metric("ai.import.llm_duration_ms", performance.now() - startedAt, { provider: "none", outcome: "error" });
  throw new Error(errors.join("; ") || "IMPORT_AI_UNAVAILABLE");
}
