import { auditNumbers, templateLine } from './facts.js';
import type { BallRecord } from './engine.js';
import type { LiveBall } from './cricbuzz.js';

type Provider = { name: string; complete: (prompt: string, maxTokens: number) => Promise<string | null> };

function provider(): Provider | null {
  const gemini = process.env.GEMINI_API_KEY;
  if (gemini) {
    const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
    return {
      name: 'gemini',
      async complete(prompt, maxTokens) {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${gemini}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: maxTokens, temperature: 0.4 } }),
          signal: AbortSignal.timeout(6000)
        });
        if (!response.ok) {
          if(process.env.AI_DIAGNOSTICS==='1')console.error('Gemini HTTP '+response.status);
          return null;
        }
        const body = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        return body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim() || null;
      }
    };
  }
  const groq = process.env.GROQ_API_KEY;
  if (groq) return openAiCompatible('groq', 'https://api.groq.com/openai/v1/chat/completions', groq, process.env.GROQ_MODEL || 'llama-3.3-70b-versatile');
  const openrouter = process.env.OPENROUTER_API_KEY;
  if (openrouter) {
    const base = (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
    return openAiCompatible('openrouter', `${base}/chat/completions`, openrouter, process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini');
  }
  return null;
}

function openAiCompatible(name: string, url: string, key: string, model: string): Provider {
  return {
    name,
    async complete(prompt, maxTokens) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, temperature: 0.4, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(6000)
      });
      if (!response.ok) {
        if(process.env.AI_DIAGNOSTICS==='1')console.error(name+' HTTP '+response.status);
        return null;
      }
      const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
      return body.choices?.[0]?.message?.content?.trim() || null;
    }
  };
}

export function modelEnabled(explicit?: boolean): boolean {
  if (explicit === false) return false;
  return provider() != null;
}

async function askModel(prompt: string, maxTokens: number): Promise<string | null> {
  const active = provider();
  if (!active) return null;
  try {
    return await active.complete(prompt, maxTokens);
  } catch (error) {
    if(process.env.AI_DIAGNOSTICS==='1')console.error('AI request failed: '+(error instanceof Error?error.name:'unknown'));
    return null;
  }
}

/** The model may select facts, but cannot add claims to the published summary. */
export async function selectHighlights(facts:string[],ai:boolean):Promise<string[]> {
  const unique=[...new Set(facts)];
  if(!ai||unique.length<4)return unique.slice(0,3);
  const response=await askModel('Select the three most interesting distinct facts. Return only a JSON array of zero-based indexes. Facts: '+JSON.stringify(unique),40);
  try {
    const indexes:unknown=JSON.parse(response??'null');
    if(Array.isArray(indexes)&&indexes.length===3&&new Set(indexes).size===3&&
      indexes.every(i=>Number.isInteger(i)&&i>=0&&i<unique.length))return indexes.map(i=>unique[i]);
  } catch { /* Use scorebook facts. */ }
  return unique.slice(0,3);
}

export function sourceLine(ball:LiveBall):string {
  const who=[ball.bowler,ball.batter].filter(Boolean).join(' to ')||'Delivery';
  if(ball.wicket)return `${who}. Wicket, ${ball.wicket.kind}.`;
  if(ball.outcome==='WD')return `${who}. Wide, ${ball.totalRuns??1} run(s).`;
  if(ball.outcome==='NB')return `${who}. No-ball, ${ball.totalRuns??1} run(s) in total.`;
  if(ball.outcome==='B'||ball.outcome==='LB')return `${who}. ${ball.totalRuns??0} ${ball.outcome==='B'?'bye':'leg-bye'} run(s).`;
  return `${who}. ${ball.batterRuns===0?'Dot ball':ball.batterRuns===4?'Four':ball.batterRuns===6?'Six':ball.batterRuns+' run(s)'}.`;
}

export async function sourceCommentaryFor(ball:LiveBall,ai:boolean,diagnose=false) {
  const fallback={text:sourceLine(ball),source:'scorebook' as const};
  if(!ai)return fallback;
  const facts={batter:ball.batter,bowler:ball.bowler,outcome:ball.outcome,
    batterRuns:ball.batterRuns,totalRuns:ball.totalRuns,legal:ball.legal,wicket:ball.wicket};
  const text=await askModel(`Write one short cricket commentary sentence using only these facts. Do not invent fielders, shots or numbers.\n${JSON.stringify(facts)}`,70);
  if(!text||text.length>220||!auditNumbers(text,facts))return diagnose?
    {...fallback,reason:!text?'No model response':text.length>220?'Response too long':'Unsupported number'}:fallback;
  return {text:text.replace(/\s+/g,' ').trim(),source:'model' as const};
}

export async function commentaryFor(ball: BallRecord, ai: boolean): Promise<{ text: string; source: 'scorebook' | 'model' }> {
  const fallback = { text: templateLine(ball), source: 'scorebook' as const };
  if (!ai) return fallback;
  const payload = {
    batter: ball.batter,
    bowler: ball.bowler,
    batterRuns: ball.batterRuns,
    extras: ball.extras,
    extraKind: ball.extraKind,
    totalRuns: ball.totalRuns,
    legal: ball.legal,
    wicket: ball.wicket,
    outcome: ball.outcome
  };
  const text = await askModel(
    `You are on cricket radio. Write ONE sentence, maximum 26 words, about this single delivery. Use only this JSON. Do not mention the innings score, the total, the required rate, or any number that is not in the JSON. Do not invent a fielder.\n${JSON.stringify(payload)}`,
    80
  );
  if (!text) return fallback;
  const line = text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '');
  if (line.length > 220 || !auditNumbers(line, payload)) return fallback;
  return { text: line, source: 'model' };
}

export async function rephraseAnswer(factual: string, ai: boolean): Promise<string> {
  if (!ai) return factual;
  if (factual.startsWith('The scorebook')||factual.includes("scorebook doesn't have that")) return factual;
  const text = await askModel(
    `Rephrase this cricket scorebook answer in one sentence. You may change the wording. You must keep every number exactly. Do not add a number, a player, or a claim that is not already here. If unsure, return the original.\n${factual}`,
    90
  );
  if (!text) return factual;
  const line = text.replace(/\s+/g, ' ').trim();
  if (!auditNumbers(line, { factual, numbers: numbersOf(factual) })) return factual;
  return line;
}

function numbersOf(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
}

const BLOCKED = [
  'idiot', 'stupid', 'bastard', 'moron', 'hate you', 'kill yourself', 'kys', 'slut', 'whore',
  'retard', 'terrorist', 'go die', 'loser scum'
];

export function blockedByList(text: string): boolean {
  const folded = text.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/(.)\1{2,}/g, '$1$1').replace(/\s+/g, ' ');
  return BLOCKED.some((term) => folded.includes(term));
}

export async function moderateText(text: string, ai: boolean): Promise<boolean> {
  if (blockedByList(text)) return true;
  if (!ai || !provider()) return false;
  const verdict = await askModel(
    `You moderate a family cricket chat. Reply with exactly BLOCK or ALLOW. BLOCK hate, slurs, threats, sexual content and harassment. ALLOW banter, jokes and disappointment about the match. Message:\n${text.slice(0, 240)}`,
    8
  );
  return (verdict ?? '').trim().toUpperCase() !== 'ALLOW';
}
