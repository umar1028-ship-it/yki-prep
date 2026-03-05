import { useState, useEffect } from "react";
import { QBANK } from "./yki-qbank.js";

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────
const GEMINI_API_KEY = import.meta.env.VITE_GEMINI_API_KEY;
const FREE_DAILY_LIMIT = 15;

// ── STRIPE SETUP ─────────────────────────────────────────────────────────────
// ── HOW TO GO LIVE ──────────────────────────────────────────────────────────
//
//  STEP 1 — Create a Stripe account
//    → Go to https://stripe.com and sign up (free)
//    → Complete identity verification to enable live payments
//
//  STEP 2 — Create your product
//    → Stripe Dashboard → Products → + Add Product
//    → Name: "YKI Prep Premium"
//    → Price: €12.99, Recurring, Monthly
//    → Save the product
//
//  STEP 3 — Create a Payment Link
//    → Stripe Dashboard → Payment Links → + New
//    → Select your YKI Prep Premium product
//    → Under "After payment" set:
//         Success URL  →  https://YOUR-APP-URL/payment-success.html
//         Cancel URL   →  https://YOUR-APP-URL/?payment_cancel=true
//    → Copy the Payment Link URL (starts with https://buy.stripe.com/...)
//    → Paste it as PAYMENT_LINK below
//
//  STEP 4 — Activate the Customer Portal (for subscription management)
//    → Stripe Dashboard → Settings → Billing → Customer Portal → Activate
//    → Copy the portal URL and paste as PORTAL_LINK below
//
//  STEP 5 — Go live
//    → Set TEST_MODE to false below
//    → Deploy payment-success.html alongside your app
//
// ────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
const STRIPE_CONFIG = {
  TEST_MODE: true,  // ← set to false for live payments
  // Paste your Stripe Payment Link URL here (starts with https://buy.stripe.com/...)
  PAYMENT_LINK: "https://buy.stripe.com/YOUR_PAYMENT_LINK_HERE",
  // Paste your Stripe Customer Portal URL here
  PORTAL_LINK:  "https://billing.stripe.com/p/YOUR_PORTAL_LINK_HERE",
  PRICE:        "€12.99",
  INTERVAL:     "month",
};

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────
const SECTIONS = [
  { id:"reading",  label:"Reading",  fi:"Luetun ymmärtäminen", emoji:"📖", color:"#2563eb" },
  { id:"writing",  label:"Writing",  fi:"Kirjoittaminen",       emoji:"✍️", color:"#7c3aed" },
  { id:"grammar",  label:"Grammar",  fi:"Kielioppi",            emoji:"🔤", color:"#059669" },
  { id:"speaking", label:"Speaking", fi:"Puhuminen",            emoji:"🎤", color:"#d97706" },
];
const LEVELS = [
  { id:"basic",        label:"Basic",        sub:"A1–A2", color:"#059669" },
  { id:"intermediate", label:"Intermediate", sub:"B1–B2", color:"#d97706" },
  { id:"advanced",     label:"Advanced",     sub:"C1–C2", color:"#dc2626" },
];

function getDailyCount() {
  try { const s=JSON.parse(localStorage.getItem("yki_d")||"{}"); return s.date===new Date().toDateString()?s.count||0:0; } catch{return 0;}
}
function incrementDaily() {
  try { const c=getDailyCount()+1; localStorage.setItem("yki_d",JSON.stringify({date:new Date().toDateString(),count:c})); return c; } catch{return 0;}
}
function getStreak()  { try{return parseInt(localStorage.getItem("yki_streak")||"0");}catch{return 0;} }
function getPoints()  { try{return parseInt(localStorage.getItem("yki_pts")||"0");}catch{return 0;} }
function setPoints(p) { try{localStorage.setItem("yki_pts",String(p));}catch{} }

// ── Subscription helpers ──────────────────────────────────────────────────────
function getSubscription() {
  try {
    const raw = localStorage.getItem("yki_sub");
    if (!raw) return null;
    const sub = JSON.parse(raw);
    // Consider premium if expiry is in the future (or no expiry set yet)
    if (!sub.expiry || new Date(sub.expiry) > new Date()) return sub;
    return null; // expired
  } catch { return null; }
}
function setSubscription(data) {
  try { localStorage.setItem("yki_sub", JSON.stringify(data)); } catch {}
}
function clearSubscription() {
  try { localStorage.removeItem("yki_sub"); } catch {}
}
function getInitialPlan() {
  return getSubscription() ? "premium" : "free";
}
function getInitialEmail() {
  try { return getSubscription()?.email || ""; } catch { return ""; }
}

function estimateLevel(hist) {
  if(hist.length<5) return null;
  const r=hist.slice(-12), ratio=r.filter(h=>h.correct).length/r.length;
  return ratio>=0.78?LEVELS[2]:ratio>=0.52?LEVELS[1]:LEVELS[0];
}

function getPool(section, level, plan) {
  const all = (QBANK[level]?.[section]) || [];
  if(plan==="premium") return all;
  return all.filter(q => !q.isPremium);
}

// ─────────────────────────────────────────────────────────────────────────────
// AI FEEDBACK
// ─────────────────────────────────────────────────────────────────────────────
function getFallbackFeedback(q, userAnswer, isCorrect) {
  if (q.type === "mc") {
    const correct = q.options?.[q.correct];
    const chosen = q.options?.[userAnswer];
    if (isCorrect) return `Great job! "${correct}" is the right answer. ${q.explanation || "Well done — keep going!"}`;
    return `Good try! You chose "${chosen}" but the correct answer is "${correct}". ${q.explanation || "Review this grammar point and try similar questions."}`;
  }
  if (q.type === "fill") {
    const correct = q.correctAnswers?.[0];
    if (isCorrect) return `Excellent! "${correct}" is the right form. ${q.explanation || "Great work on this grammar point!"}`;
    return `Good attempt! The correct form is "${correct}". You wrote "${userAnswer}". ${q.explanation || "Pay attention to the verb form or case ending required here."}`;
  }
  if (q.type === "open") {
    const wc = String(userAnswer).trim().split(/\s+/).filter(Boolean).length;
    const minW = q.minWords || 50;
    if (wc < minW) return `Good start! Your answer has ${wc} words but the task requires at least ${minW}. Try expanding with more details.${q.sampleAnswer?` Sample: "${q.sampleAnswer.slice(0,150)}..."` : ""}`;
    return `Well done with ${wc} words! Check that you addressed all parts of the task.${q.sampleAnswer?` Compare with: "${q.sampleAnswer.slice(0,150)}..."` : ""}`;
  }
  if (q.type === "speak") {
    const wc = String(userAnswer).trim().split(/\s+/).filter(Boolean).length;
    const minW = q.minWords || 30;
    if (wc < minW) return `Good effort! Aim for at least ${minW} words — you wrote ${wc}.${q.tips?` Tip: ${q.tips}` : ""}`;
    return `Nice work with ${wc} words!${q.tips?` Remember: ${q.tips}` : ""}${q.sampleAnswer?` Sample: "${q.sampleAnswer.slice(0,150)}..."` : ""}`;
  }
  return "Good effort — keep practising your Finnish, you are making great progress!";
}

async function getAIFeedback(q, userAnswer, isCorrect) {

  const systemInstruction = `You are an expert Finnish language teacher helping students prepare for the YKI exam.
Your most important job is to explain GRAMMAR RULES clearly and specifically — not just state which answer is right.

Every response MUST include:
- The NAME of the grammar rule (e.g. "inessive case", "partitive case", "conditional mood", "verb type 1 conjugation")
- WHY that rule applies in this specific sentence
- What each WRONG answer actually means grammatically and when it IS used correctly in Finnish
- A simple Finnish example sentence showing the correct form used naturally, with English translation
- A practical memory tip the student can use to remember the rule

You are also familiar with these excellent Finnish grammar resources and may reference them by name when relevant:
- uusikielemme.fi — comprehensive Finnish grammar explanations with clear examples, excellent for case endings and verb forms
- thefinnishteacher.com — practical Finnish grammar lessons written in accessible English
- Suomen Mestari 1-4 — widely used Finnish course books, excellent grammar tables
- Oma Suomi 1-2 — clear everyday grammar with good contextual explanations
- No Niin 1-4 — communicative approach, great for practical spoken usage

Only recommend a specific resource when you are genuinely confident it covers the exact grammar point being discussed.
You write in warm, encouraging English. You never skip the grammar explanation. You always end with encouragement.`;

  const resources = `When relevant, you may suggest one of these resources for further study:
- uusikielemme.fi — deep grammar explanations, great for cases and verb forms
- thefinnishteacher.com — accessible grammar lessons in English
- Suomen Mestari 1-4, Oma Suomi 1-2, No Niin 1-4 — Finnish course book series
Only mention a resource if you are genuinely confident it covers this exact grammar point.`;

  let prompt = "";

  if (q.type === "mc") {
    const correct = q.options?.[q.correct];
    const chosen = q.options?.[userAnswer];

    prompt = `A student is practising for the Finnish YKI exam. Analyse this question and give detailed grammar feedback.

QUESTION: "${q.question?.replace(/\n/g," ")}"
${q.passage ? `READING PASSAGE: "${q.passage?.slice(0,300)}"` : ""}
ALL OPTIONS: ${q.options?.map((o,i)=>`${String.fromCharCode(65+i)}: "${o}"`).join(" | ")}
STUDENT CHOSE: "${chosen}" — ${isCorrect?"CORRECT ✓":"WRONG ✗"}
CORRECT ANSWER: "${correct}"
${q.explanation?`OFFICIAL EXPLANATION: "${q.explanation}"`:""}
${q.category?`GRAMMAR CATEGORY: "${q.category}"`:""}
${q.taskType?`TASK TYPE: "${q.taskType}"`:""}

Write feedback of exactly 7-8 sentences using this structure:

Sentence 1: Warm opening — "Great work!" if correct, "Good try, let's break this down!" if wrong.

Sentence 2: State which answer is correct and which is wrong in plain terms.

Sentence 3 — GRAMMAR RULE (MOST IMPORTANT): Name the exact Finnish grammar rule that makes "${correct}" the correct answer. Be specific — for example: "The word '${correct}' uses the INESSIVE CASE (the -ssa/-ssä ending), which in Finnish expresses location inside something, answering the question 'missä?' (where?)" OR "This is the GENITIVE CASE (the -n ending), used in Finnish to show ownership or possession, like 'minun kirjani' (my book)." Always name the case or form and explain what it does.

Sentence 4 — WHY WRONG OPTIONS FAIL (MOST IMPORTANT): For each wrong option, explain exactly what grammatical form it is and when it WOULD be correct in Finnish. For example: "The option 'minusta' is the ELATIVE CASE (-sta/-stä), which expresses movement away from something or is used for opinions — for example 'Minusta se on hyvä idea' means 'In my opinion it is a good idea'. It is wrong here because we need possession, not an opinion." Do this for every wrong option, not just the one the student chose.

Sentence 5 — EXAMPLE: Give 1-2 short Finnish example sentences using the correct form naturally, with English translation in brackets. Make the examples simple and memorable.

Sentence 6 — MEMORY TIP: Give a concrete, memorable trick to remember when to use this form. For example: "A good trick: ask yourself 'missä?' (where is it?) — if the answer is inside something, use -ssa/-ssä. Ask 'mistä?' (where from?) — use -sta/-stä. Ask 'mihin?' (where to?) — use -an/-ään."

Sentence 7-8: Warm encouraging close referencing their YKI exam goal. Suggest a resource if relevant.

${resources}`;

  } else if (q.type === "fill") {
    prompt = `A student is practising for the Finnish YKI exam. Analyse this fill-in-the-blank question and give detailed grammar feedback.

QUESTION: "${q.question?.replace(/\n/g," ")}"
STUDENT WROTE: "${userAnswer}" — ${isCorrect?"CORRECT ✓":"WRONG ✗"}
CORRECT ANSWER: "${q.correctAnswers?.[0]}"
ALL ACCEPTED ANSWERS: ${q.correctAnswers?.join(", ")}
${q.explanation?`OFFICIAL EXPLANATION: "${q.explanation}"`:""}
${q.category?`GRAMMAR CATEGORY: "${q.category}"`:""}

Write feedback of exactly 7-8 sentences using this structure:

Sentence 1: Warm opening — "Excellent!" if correct, "Good attempt, let's understand this!" if wrong.

Sentence 2: State clearly whether the answer is right or wrong.

Sentence 3 — GRAMMAR RULE (MOST IMPORTANT): Name the exact Finnish grammar rule. What is the grammatical form of "${q.correctAnswers?.[0]}" and WHY is it required here? For example: "The correct form '${q.correctAnswers?.[0]}' is the PARTITIVE CASE, used here because the verb 'juoda' (to drink) always requires a partitive object in Finnish when the action is ongoing or the quantity is not completely defined — like drinking some water rather than a specific whole unit."

Sentence 4 — WORD FORMATION: Show exactly how the word is built step by step. For example: "To form the partitive of 'vesi': the base stem changes from 'vesi' to 'vete', then the partitive ending '-ä' is added (following vowel harmony since 'e' is a front vowel), giving us 'vettä'. The double 'tt' appears because of consonant gradation." Be specific to the actual word in this question.

Sentence 5 — WRONG ANSWER ANALYSIS: If the student got it wrong, explain what grammatical form they wrote and when that form IS used correctly. If correct, give a contrasting example showing when a different form would be needed instead.

Sentence 6 — PARALLEL EXAMPLE: Give another Finnish word that follows the exact same rule, showing the full transformation with English translation. This helps the student see the pattern.

Sentence 7 — MEMORY TIP: Give a concrete memory tip specific to this rule. For example: "Remember: after words expressing quantity like 'paljon' (a lot), 'vähän' (a little), 'lasi' (a glass of), always use partitive. Think of partitive as the 'some of' case — 'vettä' = 'some water'."

Sentence 8: Warm encouraging close. Suggest a resource if relevant.

${resources}`;

  } else if (q.type === "open" || q.type === "speak") {
    const wc = String(userAnswer).trim().split(/\s+/).filter(Boolean).length;
    const minW = q.minWords || 30;
    const isSpeak = q.type === "speak";

    prompt = `A student is practising for the Finnish YKI exam. Give detailed feedback on their ${isSpeak?"speaking (written response)":"writing"} task.

TASK TYPE: "${q.taskType}"
TASK PROMPT: "${q.question?.slice(0,300)}"
MINIMUM WORDS REQUIRED: ${minW}
STUDENT WROTE (${wc} words): "${String(userAnswer).slice(0,600)}"
${q.sampleAnswer?`SAMPLE ANSWER FOR REFERENCE: "${q.sampleAnswer.slice(0,400)}"`:""}
${q.rubric?`ASSESSMENT CRITERIA: ${Array.isArray(q.rubric)?q.rubric.join(", "):q.rubric}`:""}

Write feedback of exactly 7-8 sentences using this structure:

Sentence 1: Warm genuine opening that acknowledges their specific effort.

Sentence 2 — TASK COMPLETION: Did they address ALL parts of the task prompt? List specifically what was done well and what was missed or incomplete.

Sentence 3 — STRENGTH (quote their text): Identify one specific strength. Quote their exact words and explain why that phrasing works well in Finnish. For example: "Your phrase 'Haluaisin varata ajan' is excellent — using the conditional 'haluaisin' instead of 'haluan' makes the request sound polite and natural, which is exactly what YKI assessors look for."

Sentence 4 — GRAMMAR FEEDBACK (MOST IMPORTANT): Find one specific grammar point to teach. Quote their exact wording, give the corrected version, and explain the full grammar rule. For example: "You wrote 'minä menee töihin' but the correct form is 'minä menen töihin' — in Finnish, the FIRST PERSON SINGULAR (minä) always takes the personal ending -n, so: mene- (verb stem) + n = menen. The ending -ee belongs to the THIRD PERSON SINGULAR (hän menee). This is a verb type 1 conjugation pattern." If their grammar is perfect, identify a vocabulary or style improvement with a full explanation instead.

Sentence 5 — REGISTER AND STYLE: Comment on whether the tone matches the task. Is it appropriately formal (virallinen) or informal (epävirallinen)? Give a specific example from their text and explain the register rule. For example: "For this task you need formal Finnish — using 'Hyvä asiakaspalvelu' as your opening instead of 'Hei' would be more appropriate for a complaint letter."

Sentence 6 — STRUCTURE: Comment on the structure. ${isSpeak?"For speaking tasks, mention whether they addressed the situation clearly and used appropriate conversational phrases.":"For writing tasks, comment on whether the greeting, main content, and closing are all present and appropriate."} Quote specifically what is there and what is missing.

Sentence 7 — WORD COUNT${wc<minW?" AND EXPANSION SUGGESTIONS":""}:
${wc<minW
  ? `The response is too short at ${wc} words — the minimum is ${minW}. Suggest 2-3 specific sentences or ideas the student could add. For example: "You could add a sentence explaining when you are available, a sentence asking for confirmation, and a polite closing like 'Ystävällisin terveisin'."`
  : `The word count of ${wc} words meets the requirement. Give one specific tip for making the response even stronger — for example a useful Finnish phrase or connector word they could add.`}

Sentence 8: Warm encouraging close mentioning their YKI exam preparation. Suggest a resource if relevant for the grammar point identified.

${resources}`;
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: 1500,
            temperature: 0.7,
          }
        })
      }
    );

    if (!res.ok) {
      const err = await res.json();
      console.error("Gemini error:", res.status, JSON.stringify(err?.error || err));
      return getFallbackFeedback(q, userAnswer, isCorrect);
    }
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    return text || getFallbackFeedback(q, userAnswer, isCorrect);
  } catch (e) {
    console.error("Feedback error:", e);
    return getFallbackFeedback(q, userAnswer, isCorrect);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SPEAKING RECORDER
// ─────────────────────────────────────────────────────────────────────────────
function SpeakingRecorder({ minWords, onTranscriptChange, disabled, font }) {
  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [interimText, setInterimText] = useState("");
  const [supported, setSupported] = useState(true);
  const [micStatus, setMicStatus] = useState("unknown"); // unknown | granted | denied | prompt
  const [error, setError] = useState("");
  const [recognition, setRecognition] = useState(null);

  useEffect(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setSupported(false); return; }
    // Check existing permission state if Permissions API available
    if (navigator.permissions) {
      navigator.permissions.query({ name: "microphone" }).then(result => {
        setMicStatus(result.state); // granted | denied | prompt
        result.onchange = () => setMicStatus(result.state);
      }).catch(() => setMicStatus("unknown"));
    }
  }, []);

  function requestMicAndRecord() {
    // Explicitly request mic permission first
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then(stream => {
        stream.getTracks().forEach(t => t.stop()); // stop preview stream
        setMicStatus("granted");
        setError("");
        startRecording();
      })
      .catch(err => {
        setMicStatus("denied");
        setError("denied");
      });
  }

  function startRecording() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    setError("");
    const rec = new SR();
    setRecognition(rec);
    rec.lang = "fi-FI";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finalTranscript = "";

    rec.onresult = (e) => {
      let interim = "";
      finalTranscript = "";
      for (let i = 0; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalTranscript += e.results[i][0].transcript + " ";
        else interim += e.results[i][0].transcript;
      }
      setTranscript(finalTranscript);
      setInterimText(interim);
      onTranscriptChange(finalTranscript.trim());
    };

    rec.onerror = (e) => {
      if (e.error === "not-allowed") { setMicStatus("denied"); setError("denied"); }
      else if (e.error === "no-speech") setError("No speech detected — please try speaking closer to the microphone.");
      else setError("Error: " + e.error + ". Please try again.");
      setIsRecording(false);
    };

    rec.onend = () => { setIsRecording(false); setInterimText(""); };
    rec.start();
    setIsRecording(true);
  }

  function stopRecording() {
    recognition?.stop();
    setIsRecording(false);
    setInterimText("");
  }

  function clearRecording() {
    setTranscript("");
    setInterimText("");
    onTranscriptChange("");
  }

  const wc = transcript.trim().split(/\s+/).filter(Boolean).length;
  const color = "#d97706";

  if (!supported) {
    return (
      <div style={{marginBottom:"14px"}}>
        <div style={{background:"rgba(220,38,38,0.07)",border:"1px solid rgba(220,38,38,0.2)",borderRadius:"12px",padding:"14px",fontSize:"13px",color:"#f87171",marginBottom:"10px"}}>
          ⚠️ Speech recognition is not supported in this browser. Please use <strong>Chrome</strong> or <strong>Edge</strong>, or type your answer below.
        </div>
        <textarea value={transcript} onChange={e=>{ setTranscript(e.target.value); onTranscriptChange(e.target.value); }}
          disabled={disabled} placeholder="Type your spoken answer here..." rows={5}
          style={{width:"100%",padding:"13px 15px",borderRadius:"12px",background:"rgba(255,255,255,0.04)",border:"1px solid rgba(255,255,255,0.1)",color:"#e2e8f0",fontSize:"14px",lineHeight:"1.75",resize:"vertical",outline:"none",fontFamily:font,boxSizing:"border-box"}}/>
      </div>
    );
  }

  // ── Mic denied — show step-by-step fix instructions ──
  if (micStatus === "denied" || error === "denied") {
    return (
      <div style={{marginBottom:"14px"}}>
        <div style={{background:"rgba(220,38,38,0.07)",border:"1px solid rgba(220,38,38,0.3)",borderRadius:"14px",padding:"18px"}}>
          <div style={{fontSize:"15px",fontWeight:800,color:"#f87171",marginBottom:"8px"}}>🎤 Microphone Access Blocked</div>
          <div style={{fontSize:"13px",color:"#94a3b8",lineHeight:"1.8",marginBottom:"14px"}}>
            Your browser has blocked microphone access. Follow these steps to enable it:
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:"8px",marginBottom:"16px"}}>
            {[
              {n:"1", text:"Tap the 🔒 lock icon or ⓘ info icon in your browser address bar"},
              {n:"2", text:'Find "Microphone" in the permissions list'},
              {n:"3", text:'Change it from "Block" to "Allow"'},
              {n:"4", text:"Reload the page and come back to this question"},
            ].map(s=>(
              <div key={s.n} style={{display:"flex",gap:"10px",alignItems:"flex-start"}}>
                <div style={{width:"22px",height:"22px",borderRadius:"50%",background:"rgba(220,38,38,0.2)",border:"1px solid rgba(220,38,38,0.4)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:"11px",fontWeight:800,color:"#f87171",flexShrink:0}}>{s.n}</div>
                <div style={{fontSize:"13px",color:"#cbd5e1",lineHeight:"1.6"}}>{s.text}</div>
              </div>
            ))}
          </div>
          <div style={{background:"rgba(217,119,6,0.08)",border:"1px solid rgba(217,119,6,0.2)",borderRadius:"10px",padding:"10px 12px",fontSize:"12px",color:"#d97706",marginBottom:"14px"}}>
            💡 On <strong>Android Chrome</strong>: Go to Settings → Site Settings → Microphone → find this site and set to Allow.
          </div>
          <button onClick={()=>{ setMicStatus("unknown"); setError(""); requestMicAndRecord(); }}
            style={{width:"100%",padding:"12px",background:"linear-gradient(135deg,#d97706,#b45309)",border:"none",borderRadius:"10px",color:"white",fontWeight:800,fontSize:"14px",cursor:"pointer",fontFamily:font}}>
            🔄 Try Again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{marginBottom:"14px"}}>
      <div style={{background:"rgba(217,119,6,0.06)",border:"1px solid rgba(217,119,6,0.2)",borderRadius:"14px",padding:"16px"}}>
        <div style={{fontSize:"10px",color:color,fontWeight:800,letterSpacing:"2px",textTransform:"uppercase",marginBottom:"4px"}}>🎤 Speaking Task</div>
        <div style={{fontSize:"12px",color:"#64748b",marginBottom:"12px"}}>Speak your answer clearly in Finnish. Tap Start Recording, then speak.</div>
        <div style={{background:"rgba(0,0,0,0.3)",borderRadius:"10px",padding:"12px",minHeight:"80px",marginBottom:"12px",fontSize:"14px",lineHeight:"1.8",color:"#e2e8f0",border:"1px solid rgba(255,255,255,0.07)"}}>
          {transcript || interimText
            ? <><span style={{color:"#e2e8f0"}}>{transcript}</span><span style={{color:"#475569",fontStyle:"italic"}}>{interimText}</span></>
            : <span style={{color:"#334155",fontStyle:"italic"}}>Your transcribed speech will appear here as you speak in Finnish...</span>
          }
        </div>
        {isRecording && (
          <div style={{display:"flex",justifyContent:"center",alignItems:"center",gap:"4px",marginBottom:"12px",height:"28px"}}>
            {[1,2,3,4,5,6,7].map(i=>(
              <div key={i} style={{width:"4px",borderRadius:"2px",background:color,animationName:"wave",animationDuration:"0.8s",animationTimingFunction:"ease-in-out",animationDelay:(i*0.1)+"s",animationIterationCount:"infinite",animationDirection:"alternate",height:"100%"}}/>
            ))}
          </div>
        )}
        <div style={{display:"flex",gap:"8px"}}>
          {!isRecording ? (
            <button onClick={micStatus==="granted" ? startRecording : requestMicAndRecord} disabled={disabled}
              style={{flex:1,padding:"12px",background:"linear-gradient(135deg,#d97706,#b45309)",border:"none",borderRadius:"10px",color:"white",fontWeight:800,fontSize:"14px",cursor:disabled?"not-allowed":"pointer",fontFamily:font}}>
              🎙️ {transcript ? "Record Again" : "Start Recording"}
            </button>
          ) : (
            <button onClick={stopRecording}
              style={{flex:1,padding:"12px",background:"linear-gradient(135deg,#dc2626,#b91c1c)",border:"none",borderRadius:"10px",color:"white",fontWeight:800,fontSize:"14px",cursor:"pointer",fontFamily:font}}>
              ⏹ Stop Recording
            </button>
          )}
          {transcript && !isRecording && (
            <button onClick={clearRecording}
              style={{padding:"12px 14px",background:"rgba(255,255,255,0.05)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:"10px",color:"#94a3b8",fontWeight:700,fontSize:"13px",cursor:"pointer",fontFamily:font}}>
              Clear
            </button>
          )}
        </div>
        {error && error !== "denied" && <div style={{marginTop:"10px",fontSize:"12px",color:"#f87171"}}>{error}</div>}
        <div style={{display:"flex",justifyContent:"space-between",marginTop:"10px",fontSize:"12px"}}>
          <span style={{color:"#475569"}}>{wc} words · min {minWords}</span>
          {wc >= minWords && <span style={{color:"#059669",fontWeight:700}}>✓ Good length</span>}
        </div>
      </div>
      <style>{`@keyframes wave{from{transform:scaleY(0.3)}to{transform:scaleY(1.0)}}`}</style>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────────────
// FEEDBACK OVERLAY
// ─────────────────────────────────────────────────────────────────────────────
function FeedbackOverlay({q, userAnswer, isCorrect, pts, onNext}) {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const accent = isCorrect ? "#059669" : "#dc2626";

  useEffect(() => {
    let cancelled = false;
    getAIFeedback(q, userAnswer, isCorrect)
      .then(t => { if(!cancelled){ setText(t); setLoading(false); }})
      .catch(()=> { if(!cancelled){ setText(getFallbackFeedback(q, userAnswer, isCorrect)); setLoading(false); }});
    return ()=>{cancelled=true;};
  }, []);

  return (
    <div style={{position:"fixed",inset:0,zIndex:999,display:"flex",alignItems:"flex-start",justifyContent:"center",padding:"16px",backdropFilter:"blur(8px)",background:"rgba(2,8,18,0.92)",overflowY:"auto"}}>
      <div style={{background:"#0c1824",border:`1.5px solid ${accent}40`,borderRadius:"24px",padding:"24px",maxWidth:"520px",width:"100%",marginTop:"20px",boxShadow:`0 0 60px ${accent}12,0 30px 80px rgba(0,0,0,0.7)`}}>
        <div style={{display:"flex",gap:"14px",alignItems:"flex-start",marginBottom:"16px"}}>
          <div style={{width:"44px",height:"44px",flexShrink:0,borderRadius:"50%",background:isCorrect?"linear-gradient(135deg,#059669,#10b981)":"linear-gradient(135deg,#dc2626,#ef4444)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:"20px",fontWeight:900,color:"white",boxShadow:`0 4px 14px ${accent}50`}}>
            {isCorrect?"✓":"✗"}
          </div>
          <div style={{flex:1}}>
            <div style={{fontSize:"10px",letterSpacing:"2.5px",textTransform:"uppercase",color:accent,fontWeight:800,marginBottom:"3px"}}>{isCorrect?"Excellent!":"Let's learn"}</div>
            <div style={{fontSize:"15px",fontWeight:700,color:"#f1f5f9",fontFamily:"'Palatino Linotype',serif"}}>Grammar Feedback</div>
          </div>
          <div style={{background:`${accent}18`,border:`1px solid ${accent}35`,borderRadius:"20px",padding:"4px 12px",fontSize:"12px",fontWeight:800,color:accent,flexShrink:0}}>+{pts} pts</div>
        </div>
        <div style={{background:"rgba(255,255,255,0.03)",borderRadius:"14px",padding:"16px",minHeight:"80px",fontSize:"13.5px",lineHeight:"2.0",color:"#cbd5e1",border:"1px solid rgba(255,255,255,0.06)",whiteSpace:"pre-wrap"}}>
          {loading
            ? <div style={{display:"flex",alignItems:"center",gap:"10px",color:"#475569"}}>
                <div style={{width:"14px",height:"14px",border:`2px solid ${accent}50`,borderTopColor:accent,borderRadius:"50%",animation:"spin .7s linear infinite"}}/>
                Analysing grammar...
              </div>
            : text}
        </div>
        {q.sampleAnswer && (q.type==="open"||q.type==="speak") && (
          <details style={{marginTop:"10px"}}>
            <summary style={{fontSize:"12px",color:"#4f8fff",cursor:"pointer",fontWeight:700}}>📝 View sample answer</summary>
            <div style={{marginTop:"8px",background:"rgba(79,143,255,0.06)",borderRadius:"10px",padding:"12px",fontSize:"13px",color:"#94a3b8",lineHeight:"1.7",whiteSpace:"pre-wrap"}}>{q.sampleAnswer}</div>
          </details>
        )}
        <button onClick={onNext} style={{marginTop:"16px",width:"100%",padding:"14px",background:isCorrect?"linear-gradient(135deg,#059669,#10b981)":"linear-gradient(135deg,#2563eb,#3b82f6)",border:"none",borderRadius:"14px",color:"white",fontWeight:800,fontSize:"15px",cursor:"pointer",fontFamily:"inherit"}}>
          Next Question →
        </button>
      </div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN APP
// ─────────────────────────────────────────────────────────────────────────────
export default function YKIApp() {
  const [screen, setScreen]         = useState("home");
  const [plan, setPlan]             = useState(getInitialPlan);
  const [tab, setTab]               = useState("practice");
  const [selSection, setSelSection] = useState(null);
  const [selLevel, setSelLevel]     = useState(null);
  const [questions, setQuestions]   = useState([]);
  const [qIdx, setQIdx]             = useState(0);
  const [mcAnswer, setMcAnswer]     = useState(null);
  const [textAnswer, setTextAnswer] = useState("");
  const [showFB, setShowFB]         = useState(false);
  const [isCorrect, setIsCorrect]   = useState(false);
  const [sessHist, setSessHist]     = useState([]);
  const [allHist, setAllHist]       = useState([]);
  const [streak]                    = useState(getStreak());
  const [totalPts, setTotalPts]     = useState(getPoints());
  const [dailyCount, setDailyCount] = useState(getDailyCount());
  const [translation, setTranslation]   = useState({});
  const [translating, setTranslating]   = useState({});
  const [subEmail, setSubEmail]         = useState(getInitialEmail);
  const [payNotice, setPayNotice]       = useState("");

  // ── Handle Stripe redirect back to app ──
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("payment_success") === "true") {
      // Set premium subscription with 31-day expiry (Stripe webhooks would update this in production)
      const expiry = new Date();
      expiry.setDate(expiry.getDate() + 31);
      const email = params.get("email") || "";
      setSubscription({ status: "active", expiry: expiry.toISOString(), email, activatedAt: new Date().toISOString() });
      setPlan("premium");
      setSubEmail(email);
      setPayNotice("success");
      setTab("practice");
      // Clean URL
      window.history.replaceState({}, "", window.location.pathname);
    } else if (params.get("payment_cancel") === "true") {
      setPayNotice("cancelled");
      setTab("upgrade");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const q           = questions[qIdx];
  const sectionMeta = SECTIONS.find(s=>s.id===selSection);
  const levelMeta   = LEVELS.find(l=>l.id===selLevel);
  const atLimit     = plan==="free" && dailyCount>=FREE_DAILY_LIMIT;
  const wc          = textAnswer.trim().split(/\s+/).filter(Boolean).length;
  const canSubmit   = q?.type==="mc" ? mcAnswer!==null : q?.type==="fill" ? textAnswer.trim().length>0 : wc>=(q?.minWords||5);
  const pct         = questions.length ? Math.round(qIdx/questions.length*100) : 0;
  const estimated   = estimateLevel(allHist);
  const font        = "'Palatino Linotype','Book Antiqua',Palatino,serif";
  const bg          = "linear-gradient(160deg,#020c18 0%,#071224 40%,#020c18 100%)";

  async function translateText(key, text) {
    if (translation[key]) { setTranslation(t=>({...t,[key]:""})); return; } // toggle off
    setTranslating(t=>({...t,[key]:true}));
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${GEMINI_API_KEY}`,
        { method:"POST", headers:{"Content-Type":"application/json"},
          body: JSON.stringify({
            contents:[{role:"user",parts:[{text:`Translate the following Finnish text to English. Return ONLY the translation, nothing else:

${text}`}]}],
            generationConfig:{maxOutputTokens:400,temperature:0.1}
          })
        }
      );
      const data = await res.json();
      const translated = data.candidates?.[0]?.content?.parts?.[0]?.text || "Translation unavailable.";
      setTranslation(t=>({...t,[key]:translated}));
    } catch(e) {
      setTranslation(t=>({...t,[key]:"Translation failed. Please try again."}));
    }
    setTranslating(t=>({...t,[key]:false}));
  }

  function startSession() {
    const pool = getPool(selSection, selLevel, plan);
    if(!pool.length){ alert("No questions available for this combination yet."); return; }
    const shuffled = [...pool].sort(()=>Math.random()-0.5);
    setQuestions(shuffled); setQIdx(0); setSessHist([]); setMcAnswer(null); setTextAnswer(""); setShowFB(false);
    setScreen("practice");
  }

  function submitAnswer() {
    if(atLimit||!q) return;
    let correct = false;
    if(q.type==="mc")        correct = mcAnswer===q.correct;
    else if(q.type==="fill") correct = q.correctAnswers?.some(a=>a.toLowerCase().trim()===textAnswer.toLowerCase().trim());
    else                     correct = wc>=(q.minWords||5);
    const pts = correct?(q.points||10):Math.floor((q.points||10)*0.3);
    setIsCorrect(correct);
    const np=totalPts+pts; setTotalPts(np); setPoints(np);
    const nc=incrementDaily(); setDailyCount(nc);
    setSessHist(h=>[...h,{correct,section:selSection,level:selLevel}]);
    setAllHist(h=>[...h,{correct,section:selSection,level:selLevel}]);
    setShowFB(true);
  }

  function nextQuestion() {
    setShowFB(false); setMcAnswer(null); setTextAnswer(""); setTranslation({}); setTranslating({});
    if(qIdx+1 < questions.length){ setQIdx(i=>i+1); return; }
    setScreen("result");
  }

  // ── PRACTICE SCREEN ──
  if(screen==="practice") {
    if(!q) return null;
    return(
      <div style={{minHeight:"100vh",background:bg,fontFamily:font,color:"#e2e8f0"}}>
        {showFB && <FeedbackOverlay q={q} userAnswer={q.type==="mc"?mcAnswer:textAnswer} isCorrect={isCorrect} pts={isCorrect?(q.points||10):Math.floor((q.points||10)*0.3)} onNext={nextQuestion}/>}
        <div style={{display:"flex",alignItems:"center",gap:"10px",padding:"12px 16px",background:"rgba(0,0,0,0.5)",borderBottom:"1px solid rgba(255,255,255,0.05)"}}>
          <button onClick={()=>setScreen("home")} style={{background:"rgba(255,255,255,0.05)",border:"1px solid rgba(255,255,255,0.08)",borderRadius:"8px",padding:"6px 12px",color:"#94a3b8",cursor:"pointer",fontSize:"13px",fontFamily:font}}>← Back</button>
          <div style={{flex:1}}>
            <div style={{fontSize:"10px",color:"#475569",letterSpacing:"1px",textTransform:"uppercase",marginBottom:"4px"}}>{sectionMeta?.emoji} {sectionMeta?.fi} · {levelMeta?.label} ({levelMeta?.sub}){q.isPremium?" · ⭐":""}</div>
            <div style={{height:"4px",background:"rgba(255,255,255,0.07)",borderRadius:"2px",overflow:"hidden"}}>
              <div style={{height:"100%",width:`${pct}%`,background:`linear-gradient(90deg,${sectionMeta?.color||"#2563eb"},#7c3aed)`,borderRadius:"2px",transition:"width .4s"}}/>
            </div>
          </div>
          <div style={{fontSize:"11px",color:"#475569",whiteSpace:"nowrap"}}>{qIdx+1}/{questions.length}</div>
        </div>
        {plan==="free" && dailyCount>=FREE_DAILY_LIMIT-3 && !atLimit && (
          <div style={{background:"rgba(217,119,6,0.1)",borderBottom:"1px solid rgba(217,119,6,0.2)",padding:"7px 16px",fontSize:"12px",color:"#d97706",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span>⚠️ {FREE_DAILY_LIMIT-dailyCount} free questions left today</span>
            <button onClick={()=>{setScreen("home");setTab("upgrade");}} style={{background:"none",border:"none",color:"#d97706",textDecoration:"underline",cursor:"pointer",fontSize:"12px",fontFamily:font}}>Upgrade</button>
          </div>
        )}
        <div style={{padding:"18px",maxWidth:"600px",margin:"0 auto"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:"12px"}}>
            <div style={{background:`${sectionMeta?.color||"#2563eb"}20`,border:`1px solid ${sectionMeta?.color||"#2563eb"}35`,borderRadius:"20px",padding:"4px 12px",fontSize:"11px",fontWeight:700,color:sectionMeta?.color||"#2563eb",letterSpacing:"0.5px"}}>{q.taskType||"Tehtävä"}</div>
            <div style={{background:"rgba(245,158,11,0.1)",border:"1px solid rgba(245,158,11,0.2)",borderRadius:"20px",padding:"4px 12px",fontSize:"12px",fontWeight:800,color:"#f59e0b"}}>⭐ {q.points}</div>
          </div>
          {q.passage && (
            <div style={{background:"rgba(255,255,255,0.03)",borderLeft:`3px solid ${sectionMeta?.color||"#2563eb"}`,borderRadius:"0 12px 12px 0",padding:"14px 16px",marginBottom:"14px",position:"relative"}}>
              <div style={{fontFamily:"'Courier New',monospace",fontSize:"13px",lineHeight:"1.8",color:"#94a3b8",whiteSpace:"pre-wrap"}}>{q.passage}</div>
              {translation.passage && <div style={{marginTop:"10px",padding:"10px 12px",background:"rgba(37,99,235,0.08)",border:"1px solid rgba(37,99,235,0.2)",borderRadius:"8px",fontSize:"13px",color:"#93c5fd",lineHeight:"1.7",whiteSpace:"pre-wrap"}}>🇬🇧 {translation.passage}</div>}
              <button onClick={()=>translateText("passage", q.passage)}
                style={{marginTop:"8px",padding:"4px 10px",background:"rgba(37,99,235,0.1)",border:"1px solid rgba(37,99,235,0.25)",borderRadius:"20px",color:"#60a5fa",fontSize:"11px",fontWeight:700,cursor:"pointer",fontFamily:font}}>
                {translating.passage ? "Translating..." : translation.passage ? "Hide translation" : "🇬🇧 Translate passage"}
              </button>
            </div>
          )}
          <div style={{background:"rgba(255,255,255,0.04)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:"14px",padding:"18px",marginBottom:"14px"}}>
            <div style={{fontSize:"15px",lineHeight:"1.8",color:"#e2e8f0",whiteSpace:"pre-wrap"}}>{q.question}</div>
            {translation.question && <div style={{marginTop:"10px",padding:"10px 12px",background:"rgba(37,99,235,0.08)",border:"1px solid rgba(37,99,235,0.2)",borderRadius:"8px",fontSize:"13px",color:"#93c5fd",lineHeight:"1.7",whiteSpace:"pre-wrap"}}>🇬🇧 {translation.question}</div>}
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginTop:"10px",flexWrap:"wrap",gap:"6px"}}>
              <button onClick={()=>translateText("question", q.question)}
                style={{padding:"4px 10px",background:"rgba(37,99,235,0.1)",border:"1px solid rgba(37,99,235,0.25)",borderRadius:"20px",color:"#60a5fa",fontSize:"11px",fontWeight:700,cursor:"pointer",fontFamily:font}}>
                {translating.question ? "Translating..." : translation.question ? "Hide translation" : "🇬🇧 Translate question"}
              </button>
              {q.category && <div style={{fontSize:"10px",color:"#475569",letterSpacing:"1px"}}>📚 {q.category}</div>}
            </div>
          </div>
          {q.tips?.length>0 && (
            <div style={{background:"rgba(37,99,235,0.06)",border:"1px solid rgba(37,99,235,0.12)",borderRadius:"12px",padding:"12px 14px",marginBottom:"14px"}}>
              <div style={{fontSize:"10px",color:"#2563eb",fontWeight:800,letterSpacing:"1.5px",textTransform:"uppercase",marginBottom:"6px"}}>💡 Tips</div>
              {q.tips.filter(t=>t&&t.trim()).map((t,i)=><div key={i} style={{fontSize:"12px",color:"#7ea8de",marginBottom:"3px"}}>· {t}</div>)}
            </div>
          )}
          {q.type==="mc" && (
            <div style={{display:"flex",flexDirection:"column",gap:"8px",marginBottom:"16px"}}>
              {q.options?.map((opt,i)=>(
                <div key={i} onClick={()=>!atLimit&&setMcAnswer(i)} style={{padding:"13px 15px",borderRadius:"12px",cursor:atLimit?"not-allowed":"pointer",background:mcAnswer===i?`${sectionMeta?.color||"#2563eb"}15`:"rgba(255,255,255,0.03)",border:mcAnswer===i?`1.5px solid ${sectionMeta?.color||"#2563eb"}`:"1px solid rgba(255,255,255,0.07)",color:mcAnswer===i?sectionMeta?.color||"#2563eb":"#cbd5e1",fontWeight:mcAnswer===i?700:400,fontSize:"14px",lineHeight:"1.5",display:"flex",gap:"10px",alignItems:"flex-start",transition:"all .12s"}}>
                  <span style={{color:"#475569",fontWeight:800,flexShrink:0,fontSize:"12px",marginTop:"1px"}}>{String.fromCharCode(65+i)}.</span><span>{opt}</span>
                </div>
              ))}
            </div>
          )}
          {q.type==="fill" && (
            <input value={textAnswer} onChange={e=>setTextAnswer(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&canSubmit&&!atLimit)submitAnswer();}} disabled={atLimit} placeholder="Kirjoita vastauksesi..." style={{width:"100%",padding:"14px 15px",borderRadius:"12px",background:"rgba(255,255,255,0.05)",border:"1px solid rgba(255,255,255,0.1)",color:"#e2e8f0",fontSize:"15px",marginBottom:"14px",outline:"none",fontFamily:font,boxSizing:"border-box"}}/>
          )}
          {q.type==="open" && (
            <div style={{marginBottom:"14px"}}>
              <textarea value={textAnswer} onChange={e=>setTextAnswer(e.target.value)} disabled={atLimit} placeholder={q.placeholder||"Kirjoita vastauksesi tähän..."} rows={6} style={{width:"100%",padding:"13px 15px",borderRadius:"12px",background:"rgba(255,255,255,0.04)",border:"1px solid rgba(255,255,255,0.1)",color:"#e2e8f0",fontSize:"14px",lineHeight:"1.75",resize:"vertical",outline:"none",fontFamily:font,boxSizing:"border-box"}}/>
              <div style={{display:"flex",justifyContent:"space-between",marginTop:"5px",fontSize:"12px"}}>
                <span style={{color:"#475569"}}>{wc} words · min {q.minWords}</span>
                {wc>=(q.minWords||0) && <span style={{color:"#059669",fontWeight:700}}>✓ Good length</span>}
              </div>
            </div>
          )}
          {q.type==="speak" && (
            <SpeakingRecorder
              minWords={q.minWords||30}
              onTranscriptChange={t=>setTextAnswer(t)}
              disabled={atLimit}
              font={font}
            />
          )}
          {atLimit ? (
            <div style={{textAlign:"center",padding:"16px",background:"rgba(220,38,38,0.07)",border:"1px solid rgba(220,38,38,0.2)",borderRadius:"14px"}}>
              <div style={{fontSize:"15px",fontWeight:700,color:"#dc2626",marginBottom:"6px"}}>Daily limit reached ({FREE_DAILY_LIMIT}/{FREE_DAILY_LIMIT})</div>
              <div style={{fontSize:"13px",color:"#64748b",marginBottom:"14px"}}>Come back tomorrow, or go Premium for unlimited practice.</div>
              <button onClick={()=>{setScreen("home");setTab("upgrade");}} style={{background:"linear-gradient(135deg,#d97706,#b45309)",border:"none",borderRadius:"12px",padding:"11px 22px",color:"white",fontWeight:800,fontSize:"14px",cursor:"pointer",fontFamily:font}}>Upgrade to Premium</button>
            </div>
          ) : (
            <button disabled={!canSubmit} onClick={submitAnswer} style={{width:"100%",padding:"15px",background:canSubmit?`linear-gradient(135deg,${sectionMeta?.color||"#2563eb"},${sectionMeta?.color||"#2563eb"}bb)`:"rgba(255,255,255,0.04)",border:canSubmit?"none":"1px solid rgba(255,255,255,0.07)",borderRadius:"14px",color:canSubmit?"white":"#475569",fontWeight:800,fontSize:"15px",cursor:canSubmit?"pointer":"not-allowed",fontFamily:font,opacity:canSubmit?1:0.5,transition:"opacity .2s"}}>
              Submit Answer
            </button>
          )}
        </div>
        <style>{`*{box-sizing:border-box} textarea,input{font-family:inherit} @keyframes spin{to{transform:rotate(360deg)}}`}</style>
      </div>
    );
  }

  // ── RESULT SCREEN ──
  if(screen==="result") {
    const tot=sessHist.length, cor=sessHist.filter(h=>h.correct).length;
    const p=tot?Math.round(cor/tot*100):0;
    return(
      <div style={{minHeight:"100vh",background:bg,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"30px 20px",fontFamily:font,color:"#e2e8f0"}}>
        <div style={{fontSize:"56px",marginBottom:"6px"}}>{p>=85?"🥇":p>=65?"🥈":p>=45?"🥉":"📚"}</div>
        <div style={{fontSize:"38px",fontWeight:800,marginBottom:"4px",background:p>=65?"linear-gradient(135deg,#059669,#10b981)":"linear-gradient(135deg,#2563eb,#7c3aed)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{p}%</div>
        <div style={{color:"#64748b",fontSize:"14px",marginBottom:"24px"}}>{cor} correct / {tot} questions</div>
        <div style={{background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:"16px",padding:"20px",width:"100%",maxWidth:"360px",marginBottom:"18px"}}>
          {[["Section",sectionMeta?.label],["Level",`${levelMeta?.label} (${levelMeta?.sub})`],["Score",`${cor}/${tot}`],["Accuracy",`${p}%`]].map(([k,v])=>(
            <div key={k} style={{display:"flex",justifyContent:"space-between",padding:"9px 0",borderBottom:"1px solid rgba(255,255,255,0.05)"}}>
              <span style={{color:"#64748b",fontSize:"13px"}}>{k}</span><span style={{fontWeight:700,color:"#e2e8f0"}}>{v}</span>
            </div>
          ))}
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:"10px",width:"100%",maxWidth:"360px"}}>
          <button onClick={startSession} style={{padding:"14px",background:"linear-gradient(135deg,#2563eb,#7c3aed)",border:"none",borderRadius:"14px",color:"white",fontWeight:800,fontSize:"15px",cursor:"pointer",fontFamily:font}}>Practice Again</button>
          <button onClick={()=>{setScreen("home");setSessHist([]);}} style={{padding:"14px",background:"rgba(255,255,255,0.04)",border:"1px solid rgba(255,255,255,0.08)",borderRadius:"14px",color:"#94a3b8",fontWeight:700,fontSize:"15px",cursor:"pointer",fontFamily:font}}>Back to Home</button>
        </div>
        <style>{`*{box-sizing:border-box}`}</style>
      </div>
    );
  }

  // ── HOME SCREEN ──
  return(
    <div style={{minHeight:"100vh",background:bg,fontFamily:font,color:"#e2e8f0"}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"13px 16px",background:"rgba(0,0,0,0.5)",borderBottom:"1px solid rgba(255,255,255,0.05)"}}>
        <div style={{display:"flex",alignItems:"center",gap:"10px"}}>
          <div style={{width:"36px",height:"36px",borderRadius:"9px",background:"linear-gradient(135deg,#1d4ed8,#7c3aed)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:"18px"}}>🇫🇮</div>
          <div>
            <div style={{fontSize:"16px",fontWeight:800,letterSpacing:"-0.3px",background:"linear-gradient(135deg,#e2e8f0,#94a3b8)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>YKI Prep</div>
            <div style={{fontSize:"8px",color:"#334155",letterSpacing:"2px",textTransform:"uppercase"}}>Finnish Proficiency Trainer</div>
          </div>
        </div>
        <div style={{display:"flex",gap:"7px",alignItems:"center"}}>
          <div style={{background:"rgba(255,255,255,0.05)",borderRadius:"20px",padding:"4px 10px",fontSize:"12px",fontWeight:800,color:"#fb923c",border:"1px solid rgba(251,146,60,0.2)"}}>🔥 {streak}</div>
          <div style={{background:"rgba(255,255,255,0.05)",borderRadius:"20px",padding:"4px 10px",fontSize:"12px",fontWeight:800,color:"#f59e0b",border:"1px solid rgba(245,158,11,0.2)"}}>⭐ {totalPts}</div>
          <div onClick={()=>setTab("upgrade")} style={{background:plan==="premium"?"linear-gradient(135deg,#d97706,#92400e)":"rgba(255,255,255,0.05)",borderRadius:"20px",padding:"4px 11px",fontSize:"11px",fontWeight:800,color:plan==="premium"?"#fef3c7":"#94a3b8",cursor:"pointer",border:`1px solid ${plan==="premium"?"rgba(217,119,6,0.4)":"rgba(255,255,255,0.08)"}`}}>
            {plan==="premium"?"⭐ Premium":"Free ↑"}
          </div>
        </div>
      </div>

      <div style={{display:"flex",background:"rgba(0,0,0,0.3)",borderBottom:"1px solid rgba(255,255,255,0.05)"}}>
        {["practice","progress","upgrade"].map(t=>(
          <button key={t} onClick={()=>setTab(t)} style={{flex:1,padding:"12px 8px",background:"none",border:"none",borderBottom:tab===t?"2px solid #2563eb":"2px solid transparent",color:tab===t?"#2563eb":"#475569",fontWeight:tab===t?800:500,fontSize:"12px",cursor:"pointer",textTransform:"capitalize",letterSpacing:"0.5px",fontFamily:font,transition:"color .15s"}}>{t}</button>
        ))}
      </div>

      <div style={{padding:"16px",maxWidth:"500px",margin:"0 auto"}}>

        {tab==="practice" && <>
          {estimated && (
            <div style={{background:`linear-gradient(135deg,${estimated.color}10,transparent)`,border:`1px solid ${estimated.color}25`,borderRadius:"14px",padding:"14px 16px",marginBottom:"14px",display:"flex",alignItems:"center",gap:"12px"}}>
              <div style={{fontSize:"26px"}}>🧠</div>
              <div>
                <div style={{fontSize:"9px",color:estimated.color,fontWeight:800,letterSpacing:"2px",textTransform:"uppercase"}}>Level Estimate</div>
                <div style={{fontSize:"15px",fontWeight:800,color:"#f1f5f9",marginTop:"2px"}}>You're at <span style={{color:estimated.color}}>{estimated.label}</span> ({estimated.sub})</div>
                <div style={{fontSize:"10px",color:"#475569",marginTop:"1px"}}>Based on last {Math.min(allHist.length,12)} answers</div>
              </div>
            </div>
          )}
          {plan==="free" && (
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:"10px",padding:"9px 14px",marginBottom:"14px"}}>
              <div style={{fontSize:"12px",color:"#64748b"}}>Today: <span style={{color:atLimit?"#dc2626":"#e2e8f0",fontWeight:700}}>{dailyCount}/{FREE_DAILY_LIMIT}</span> questions used</div>
              <div style={{width:"80px",height:"4px",background:"rgba(255,255,255,0.07)",borderRadius:"2px",overflow:"hidden"}}>
                <div style={{height:"100%",width:`${Math.min(dailyCount/FREE_DAILY_LIMIT*100,100)}%`,background:atLimit?"#dc2626":"linear-gradient(90deg,#059669,#d97706)",borderRadius:"2px",transition:"width .3s"}}/>
              </div>
            </div>
          )}
          <div style={{fontSize:"10px",color:"#475569",letterSpacing:"2px",textTransform:"uppercase",fontWeight:800,marginBottom:"10px"}}>1 — Choose Section</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"9px",marginBottom:"16px"}}>
            {SECTIONS.map(s=>{
              const sel=selSection===s.id;
              const cnt=getPool(s.id,selLevel||"basic",plan).length;
              return(
                <div key={s.id} onClick={()=>setSelSection(s.id)} style={{background:sel?`${s.color}15`:"rgba(255,255,255,0.03)",border:sel?`1.5px solid ${s.color}`:"1px solid rgba(255,255,255,0.07)",borderRadius:"13px",padding:"14px 12px",cursor:"pointer",transition:"all .12s"}}>
                  <div style={{fontSize:"20px",marginBottom:"6px"}}>{s.emoji}</div>
                  <div style={{fontSize:"13px",fontWeight:800,color:sel?s.color:"#e2e8f0",marginBottom:"2px"}}>{s.label}</div>
                  <div style={{fontSize:"10px",color:"#475569"}}>{s.fi}</div>
                  {selLevel && <div style={{fontSize:"10px",color:"#2563eb",marginTop:"3px"}}>{cnt} questions</div>}
                </div>
              );
            })}
          </div>
          {selSection && <>
            <div style={{fontSize:"10px",color:"#475569",letterSpacing:"2px",textTransform:"uppercase",fontWeight:800,marginBottom:"10px"}}>2 — Choose Level</div>
            <div style={{display:"flex",flexDirection:"column",gap:"7px",marginBottom:"16px"}}>
              {LEVELS.map(l=>{
                const sel=selLevel===l.id;
                const pool=getPool(selSection,l.id,plan);
                const freeN=(QBANK[l.id]?.[selSection]||[]).filter(q=>!q.isPremium).length;
                const paidN=(QBANK[l.id]?.[selSection]||[]).filter(q=>q.isPremium).length;
                const isEmpty=pool.length===0;
                return(
                  <div key={l.id} onClick={()=>!isEmpty&&setSelLevel(l.id)} style={{background:sel?`${l.color}10`:"rgba(255,255,255,0.03)",border:sel?`1.5px solid ${l.color}`:"1px solid rgba(255,255,255,0.07)",borderRadius:"11px",padding:"13px 15px",cursor:isEmpty?"not-allowed":"pointer",display:"flex",alignItems:"center",justifyContent:"space-between",transition:"all .12s",opacity:isEmpty?0.4:1}}>
                    <div style={{display:"flex",alignItems:"center",gap:"11px"}}>
                      <div style={{width:"9px",height:"9px",borderRadius:"50%",background:l.color,opacity:sel?1:0.3,flexShrink:0}}/>
                      <div>
                        <div style={{fontSize:"13px",fontWeight:700,color:sel?l.color:"#e2e8f0"}}>{l.label} <span style={{fontSize:"11px",color:"#475569",fontWeight:400}}>({l.sub})</span></div>
                        <div style={{fontSize:"11px",color:"#475569",marginTop:"1px"}}>
                          {isEmpty?"No questions yet":plan==="premium"?`${pool.length} questions (${freeN} free + ${paidN} premium)`:`${freeN} free questions${paidN>0?` · ${paidN} more with Premium`:""}`}
                        </div>
                      </div>
                    </div>
                    {sel && <div style={{color:l.color,fontSize:"16px",fontWeight:800}}>✓</div>}
                  </div>
                );
              })}
            </div>
          </>}
          {selSection && selLevel && (
            <button onClick={startSession} disabled={atLimit} style={{width:"100%",padding:"16px",background:atLimit?"rgba(255,255,255,0.04)":`linear-gradient(135deg,${SECTIONS.find(s=>s.id===selSection)?.color||"#2563eb"},#7c3aed)`,border:"none",borderRadius:"14px",color:atLimit?"#475569":"white",fontWeight:800,fontSize:"15px",cursor:atLimit?"not-allowed":"pointer",fontFamily:font}}>
              {atLimit?"Daily limit reached — upgrade for more":"Start Practice Session →"}
            </button>
          )}
        </>}

        {tab==="progress" && <>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"9px",marginBottom:"16px"}}>
            {[{label:"Day Streak",value:streak,icon:"🔥",color:"#fb923c"},{label:"Total Points",value:totalPts,icon:"⭐",color:"#f59e0b"},{label:"Questions",value:allHist.length,icon:"📝",color:"#2563eb"},{label:"Accuracy",value:allHist.length?`${Math.round(allHist.filter(h=>h.correct).length/allHist.length*100)}%`:"–",icon:"🎯",color:"#059669"}].map(s=>(
              <div key={s.label} style={{background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:"13px",padding:"14px",textAlign:"center"}}>
                <div style={{fontSize:"24px",marginBottom:"4px"}}>{s.icon}</div>
                <div style={{fontSize:"20px",fontWeight:800,color:s.color}}>{s.value}</div>
                <div style={{fontSize:"10px",color:"#475569",letterSpacing:"1px",textTransform:"uppercase",marginTop:"2px"}}>{s.label}</div>
              </div>
            ))}
          </div>
          {plan==="free" && (
            <div style={{background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:"13px",padding:"14px",marginBottom:"12px"}}>
              <div style={{fontSize:"11px",color:"#475569",letterSpacing:"1px",textTransform:"uppercase",marginBottom:"9px",fontWeight:700}}>Today's Progress</div>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:"7px",fontSize:"13px"}}><span style={{color:"#94a3b8"}}>Questions used</span><span style={{fontWeight:700,color:atLimit?"#dc2626":"#e2e8f0"}}>{dailyCount}/{FREE_DAILY_LIMIT}</span></div>
              <div style={{height:"5px",background:"rgba(255,255,255,0.07)",borderRadius:"3px",overflow:"hidden"}}><div style={{height:"100%",width:`${Math.min(dailyCount/FREE_DAILY_LIMIT*100,100)}%`,background:atLimit?"#dc2626":"linear-gradient(90deg,#059669,#d97706)",borderRadius:"3px",transition:"width .4s"}}/></div>
              {atLimit && <div style={{marginTop:"7px",fontSize:"12px",color:"#dc2626"}}>Limit reached. Resets tomorrow or upgrade to Premium.</div>}
            </div>
          )}
          {estimated && (
            <div style={{background:"rgba(255,255,255,0.03)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:"13px",padding:"14px"}}>
              <div style={{fontSize:"11px",color:"#475569",letterSpacing:"1px",textTransform:"uppercase",marginBottom:"9px",fontWeight:700}}>Level Estimate</div>
              <div style={{display:"flex",gap:"7px"}}>
                {LEVELS.map(l=>(
                  <div key={l.id} style={{flex:1,textAlign:"center",padding:"9px 5px",borderRadius:"9px",background:estimated.id===l.id?`${l.color}18`:"rgba(255,255,255,0.02)",border:estimated.id===l.id?`1px solid ${l.color}`:"1px solid rgba(255,255,255,0.05)"}}>
                    <div style={{fontSize:"11px",fontWeight:800,color:estimated.id===l.id?l.color:"#475569"}}>{l.label}</div>
                    <div style={{fontSize:"10px",color:"#334155",marginTop:"1px"}}>{l.sub}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {allHist.length===0 && <div style={{textAlign:"center",padding:"40px 20px",color:"#475569"}}><div style={{fontSize:"32px",marginBottom:"9px"}}>📊</div>Complete practice sessions to see your progress!</div>}
        </>}

        {tab==="upgrade" && <>

          {/* ── Payment success / cancelled notice ── */}
          {payNotice==="success" && (
            <div style={{background:"rgba(5,150,105,0.1)",border:"1px solid rgba(5,150,105,0.35)",borderRadius:"14px",padding:"14px 16px",marginBottom:"14px",display:"flex",gap:"12px",alignItems:"flex-start"}}>
              <div style={{fontSize:"22px"}}>🎉</div>
              <div>
                <div style={{fontSize:"14px",fontWeight:800,color:"#10b981",marginBottom:"3px"}}>Payment successful! Welcome to Premium.</div>
                <div style={{fontSize:"12px",color:"#64748b"}}>Your subscription is now active. Enjoy unlimited practice!</div>
              </div>
              <button onClick={()=>setPayNotice("")} style={{background:"none",border:"none",color:"#475569",cursor:"pointer",fontSize:"16px",marginLeft:"auto",padding:0}}>✕</button>
            </div>
          )}
          {payNotice==="cancelled" && (
            <div style={{background:"rgba(100,116,139,0.08)",border:"1px solid rgba(100,116,139,0.2)",borderRadius:"14px",padding:"14px 16px",marginBottom:"14px",display:"flex",gap:"12px",alignItems:"flex-start"}}>
              <div style={{fontSize:"22px"}}>↩️</div>
              <div style={{fontSize:"13px",color:"#94a3b8"}}>Payment was cancelled — no charge was made. You can upgrade any time.</div>
              <button onClick={()=>setPayNotice("")} style={{background:"none",border:"none",color:"#475569",cursor:"pointer",fontSize:"16px",marginLeft:"auto",padding:0}}>✕</button>
            </div>
          )}

          {/* ── Active Premium Card ── */}
          {plan==="premium" ? (
            <div style={{background:"linear-gradient(145deg,#0c1f12,#102818)",border:"1.5px solid rgba(5,150,105,0.4)",borderRadius:"20px",padding:"24px",marginBottom:"12px"}}>
              <div style={{display:"flex",alignItems:"center",gap:"12px",marginBottom:"16px"}}>
                <div style={{width:"48px",height:"48px",borderRadius:"50%",background:"linear-gradient(135deg,#059669,#10b981)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:"22px"}}>⭐</div>
                <div>
                  <div style={{fontSize:"18px",fontWeight:800,color:"#10b981"}}>Premium Active</div>
                  {subEmail && <div style={{fontSize:"12px",color:"#64748b",marginTop:"2px"}}>{subEmail}</div>}
                </div>
              </div>
              {(() => {
                const sub = getSubscription();
                const expiry = sub?.expiry ? new Date(sub.expiry) : null;
                const daysLeft = expiry ? Math.max(0, Math.ceil((expiry - new Date()) / (1000*60*60*24))) : null;
                return expiry ? (
                  <div style={{background:"rgba(5,150,105,0.08)",borderRadius:"10px",padding:"10px 14px",marginBottom:"16px",display:"flex",justifyContent:"space-between",fontSize:"13px"}}>
                    <span style={{color:"#64748b"}}>Next renewal</span>
                    <span style={{color:"#10b981",fontWeight:700}}>{expiry.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})} ({daysLeft}d)</span>
                  </div>
                ) : null;
              })()}
              {[
                "✅ Unlimited questions every day",
                "✅ Premium B1–B2 questions",
                "✅ AI grammar feedback on every answer",
                "✅ Speaking practice with recording",
                "✅ Progress tracking & level estimation",
              ].map(f=><div key={f} style={{fontSize:"13px",color:"#94a3b8",marginBottom:"7px"}}>{f}</div>)}
              <div style={{borderTop:"1px solid rgba(255,255,255,0.06)",marginTop:"16px",paddingTop:"16px",display:"flex",flexDirection:"column",gap:"8px"}}>
                <a href={STRIPE_CONFIG.PORTAL_LINK} target="_blank" rel="noopener noreferrer"
                  style={{display:"block",textAlign:"center",padding:"12px",background:"rgba(255,255,255,0.04)",border:"1px solid rgba(255,255,255,0.1)",borderRadius:"11px",color:"#94a3b8",fontWeight:700,fontSize:"13px",cursor:"pointer",textDecoration:"none",fontFamily:font}}>
                  ⚙️ Manage Subscription
                </a>
                <button onClick={()=>{
                  if(window.confirm("Are you sure you want to cancel your Premium subscription? You will lose access at the end of your billing period.")) {
                    window.open(STRIPE_CONFIG.PORTAL_LINK, "_blank");
                  }
                }} style={{padding:"12px",background:"none",border:"1px solid rgba(220,38,38,0.2)",borderRadius:"11px",color:"#64748b",fontWeight:600,fontSize:"12px",cursor:"pointer",fontFamily:font}}>
                  Cancel subscription
                </button>
              </div>
            </div>
          ) : (
            /* ── Upgrade Card (free user) ── */
            <div style={{background:"linear-gradient(145deg,#120e24,#1a1535)",border:"1.5px solid rgba(124,58,237,0.3)",borderRadius:"20px",padding:"24px",marginBottom:"12px",textAlign:"center"}}>
              {STRIPE_CONFIG.TEST_MODE && (
                <div style={{background:"rgba(245,158,11,0.1)",border:"1px solid rgba(245,158,11,0.25)",borderRadius:"8px",padding:"6px 12px",fontSize:"11px",color:"#f59e0b",fontWeight:700,marginBottom:"14px",display:"inline-block"}}>
                  🧪 TEST MODE — No real charges
                </div>
              )}
              <div style={{fontSize:"38px",marginBottom:"9px"}}>⭐</div>
              <div style={{fontSize:"22px",fontWeight:800,marginBottom:"5px",background:"linear-gradient(135deg,#fbbf24,#a78bfa)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",fontFamily:font}}>YKI Prep Premium</div>
              <div style={{color:"#94a3b8",marginBottom:"22px",fontSize:"13px",lineHeight:"1.7"}}>Everything you need to pass your YKI exam</div>
              {[
                "♾️ Unlimited questions every day",
                "📚 Premium B1–B2 questions from real YKI-style materials",
                "🎤 Speaking practice with audio recording",
                "🧠 AI grammar feedback on every answer",
                "📊 Progress tracking & level estimation",
              ].map(f=>(
                <div key={f} style={{display:"flex",gap:"9px",textAlign:"left",marginBottom:"9px"}}>
                  <div style={{fontSize:"13px",color:"#cbd5e1"}}>{f}</div>
                </div>
              ))}
              <div style={{margin:"20px 0 4px",fontSize:"32px",fontWeight:800,color:"#fbbf24",fontFamily:font}}>
                {STRIPE_CONFIG.PRICE}<span style={{fontSize:"14px",color:"#64748b",fontWeight:400}}>/{STRIPE_CONFIG.INTERVAL}</span>
              </div>
              <div style={{fontSize:"11px",color:"#475569",marginBottom:"6px"}}>Billed monthly · Cancel any time</div>
              <div style={{fontSize:"11px",color:"#334155",marginBottom:"18px"}}>Secured by Stripe · Visa, Mastercard, Apple Pay, Google Pay</div>
              <a href={STRIPE_CONFIG.PAYMENT_LINK} style={{display:"block",width:"100%",padding:"15px",background:"linear-gradient(135deg,#d97706,#b45309)",border:"none",borderRadius:"13px",color:"white",fontWeight:800,fontSize:"15px",cursor:"pointer",fontFamily:font,textDecoration:"none",textAlign:"center",boxSizing:"border-box"}}>
                🔒 Upgrade to Premium — {STRIPE_CONFIG.PRICE}/{STRIPE_CONFIG.INTERVAL}
              </a>
              <div style={{marginTop:"10px",fontSize:"11px",color:"#334155"}}>
                By upgrading you agree to our{" "}
                <a href="/terms.html" target="_blank" rel="noopener noreferrer" style={{color:"#475569",textDecoration:"underline"}}>Terms of Service</a>
                {" "}and{" "}
                <a href="/privacy-policy.html" target="_blank" rel="noopener noreferrer" style={{color:"#475569",textDecoration:"underline"}}>Privacy Policy</a>
              </div>
            </div>
          )}

          {/* ── Free plan summary (always visible) ── */}
          <div style={{background:"rgba(255,255,255,0.02)",border:"1px solid rgba(255,255,255,0.07)",borderRadius:"13px",padding:"16px"}}>
            <div style={{fontSize:"10px",color:"#475569",letterSpacing:"2px",textTransform:"uppercase",fontWeight:800,marginBottom:"11px"}}>Free Plan Includes</div>
            {[
              `All 4 sections & all 3 levels`,
              `${FREE_DAILY_LIMIT} questions per day`,
              `AI feedback on every answer`,
              `Streak & level tracking`,
              `🇬🇧 Question translation`,
            ].map(f=>(
              <div key={f} style={{display:"flex",gap:"7px",alignItems:"flex-start",marginBottom:"7px"}}>
                <div style={{color:"#2563eb",fontSize:"13px",flexShrink:0}}>✓</div>
                <div style={{fontSize:"13px",color:"#94a3b8"}}>{f}</div>
              </div>
            ))}
          </div>

          {/* ── Payment info footer ── */}
          <div style={{textAlign:"center",marginTop:"12px",fontSize:"11px",color:"#334155",lineHeight:"1.7"}}>
            🔒 Payments processed securely by Stripe<br/>
            Your card details are never stored on our servers<br/>
            Cancel any time from your account settings<br/>
            <div style={{marginTop:"8px",display:"flex",justifyContent:"center",gap:"16px"}}>
              <a href="/privacy-policy.html" target="_blank" rel="noopener noreferrer" style={{color:"#475569",textDecoration:"underline",fontSize:"11px"}}>Privacy Policy</a>
              <a href="/terms.html" target="_blank" rel="noopener noreferrer" style={{color:"#475569",textDecoration:"underline",fontSize:"11px"}}>Terms of Service</a>
            </div>
          </div>
        </>}

      </div>
      <style>{`*{box-sizing:border-box} button,textarea,input{font-family:inherit} ::-webkit-scrollbar{width:4px} ::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.08);border-radius:4px}`}</style>
    </div>
  );
}
