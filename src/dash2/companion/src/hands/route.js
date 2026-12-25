'use strict';
// Which asks the agent takes, and whether it starts with a look at the screen (DASH-ASK, DASH-BLIND,
// 2026-12-25). Rules only, a few regular expressions, no model: the same idea as reflex/rules.js, kept
// apart because these are about the actions that need no screen (files, the web, the PC itself).
//
//   toolAsk(text)   -> a QUESTION that can only be answered with an action ("what is the weather in
//                      Dhaka", "what is in my Downloads folder", "how much battery is left"). Until now
//                      such a question went to a model with no tools, which could only guess or say it
//                      had no access. It now goes to the agent, which finds out and then answers.
//   looksFirst(text)-> the ask is about what is on the screen right now ("click Save", "close this tab",
//                      "what does this page say"): the agent starts with a screenshot, as it always has.
//                      Anything else starts without one and looks only when it acts on the screen.
//   needGate()      -> lets a plain spoken answer hand the ask over: a reply that is exactly [NEED] is
//                      never shown or spoken, and the ask goes to the agent instead.

const LEAD = '(?:(?:hey|hi|hello|yo|ok|okay|so|um|uh|please|dash|can you|could you|would you|will you|just|now|go ahead and|i want you to|i need you to|tell me|do you know|let me know)[\\s,]+)*';

// ---- questions that need the web: anything current ----
const LIVE = new RegExp('\\b(?:weather|forecast|temperature (?:in|at|outside|today|tomorrow|now)|is it (?:raining|going to rain|hot|cold)|will it rain|sunrise|sunset|air quality|aqi'
  + '|news|headlines?|what(?:\'s| is) happening (?:in|with|at)|latest (?:on|about|in|news|update)|(?:newest|latest|current|most recent)(?: \\w+){0,2} (?:version|release|price|rate|score|news|model|edition|update)'
  + '|(?:stock|share|gold|fuel|petrol|diesel|dollar|bitcoin|crypto) (?:price|rate)s?|exchange rate|price of|how much (?:is|are|does|do) [^?]{2,60}(?: cost| worth)\\??|(?:usd|dollar|euro|pound|rupee|taka|bdt) (?:to|in) (?:usd|dollars?|euros?|pounds?|rupees?|taka|bdt)'
  + '|score of|who (?:won|is winning|scored)|match (?:result|score|schedule)|fixtures?|league table|standings'
  + '|(?:opening|office|visiting|business) hours|is [^?]{2,40} open (?:today|now|tomorrow)|when does [^?]{2,60} (?:open|close|start|begin|end|release|come out)'
  + '|(?:deadline|last date|schedule|result|notice|circular|admission|application) (?:for|of) [^?]{2,80}(?: this year| 20\\d\\d)?'
  + '|who is the (?:current |new )?(?:president|prime minister|chief|vice[- ]chancellor|governor|minister|ceo|captain|chairman|mayor)'
  + '|(?:today|this week|this month|this year|right now|currently|at the moment|these days|recently|yesterday|tomorrow)\\b[^?]{0,80}\\b(?:in the news|happening|trending|released|announced)'
  + ')\\b', 'i');
const ASKS_WEB = /\b(?:search|look(?:ing)? up|google|check|find(?: out)?|ask|browse)\b[^.?!]{0,60}\b(?:the |on the |on )?(?:web|internet|online|net)\b|\b(?:on|from) the (?:web|internet)\b|\b(?:search|look up|google)\s+(?:for\s+)?(?!my\b|this\b|the file\b)\S/i;
// ---- questions about the person's own files ----
const FOLDER = '(?:downloads?|documents?|desktop|pictures|photos|music|videos|recycle bin)';
const FILES = new RegExp('\\b(?:in|inside|from|on|of|under) (?:my |the )?' + FOLDER + '(?: folder)?\\b|\\b(?:my|the) ' + FOLDER + ' folder\\b|\\bwhat(?:\'s| is| are| files?| documents?)\\b[^?]{0,40}\\b(?:in|on) (?:my|the) ' + FOLDER + '\\b|\\b(?:how many|which|what|any|list(?: all)?(?: the| my)?) (?:files?|pdfs?|documents?|folders?|pictures?|photos?|images?|videos?|spreadsheets?|slides?)\\b', 'i');
const NAMES_FILE = /(?:^|[\s"'“(])[\w][\w .()&,+-]{0,80}\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|md|json|png|jpe?g|webp)\b/i;
const ABOUT_FILE = /\b(?:what (?:does|do|is in|is inside)|summari[sz]e|sum up|read(?: out| me)?|tell me about|explain|go through|what(?:'s| is) (?:in|inside|written in)|main points of|key points of)\b/i;
// ---- questions about this PC ----
const PC_FACT = /\b(?:battery|how much (?:charge|power|juice)|is (?:it|my (?:laptop|pc|computer)) (?:charging|plugged in)|disk space|storage(?: space)?|free space|space (?:left|free|remaining)|how much (?:space|storage|memory|ram)|memory usage|ram usage|cpu usage|how (?:busy|hot|loaded) is my (?:pc|cpu|computer)|ip address|my ip|(?:which|what) (?:wi-?fi|network)|wi-?fi (?:name|network|signal|strength)|am i (?:online|connected)|internet (?:connection|speed|working)|uptime|how long has (?:my|this) (?:pc|computer|laptop) been (?:on|running)|(?:which|what) (?:version of )?windows|what(?:'s| is) (?:running|open) (?:on my (?:pc|computer)|right now)|what (?:apps|programs|windows) (?:are|do i have) (?:open|running))\b/i;
// A "how do I" or "where is" stays a how-to in words; a command is a task and has its own rules.
const HOWTO = /\b(?:how (?:do|can|would|should) (?:i|you|we)|how to|where (?:is|are|do i|can i)|walk me|show me (?:where|how)|what (?:is|does) (?:this|that)\b)/i;
// What only makes sense about the screen in front of the person.
const ON_SCREEN_WORDS = /\b(?:this|that|these|those)\s+(?:page|tab|window|site|screen|article|video|email|message|form|file|document|doc|pdf|sheet|slide|error|dialog|popup|pop-up|button|box|field|link|text|paragraph|line|word|picture|image|chart|table|cell|row|column|result|one)\b|\b(?:on|in) (?:the |my )?screen\b|\bin front of me\b|\b(?:here|selected|highlighted)\b/i;

function toolAsk(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 400) return false;
  if (ON_SCREEN_WORDS.test(t)) return false;                     // about the screen: the screen paths answer it
  if (HOWTO.test(t) && !ASKS_WEB.test(t)) return false;
  if (PC_FACT.test(t)) return true;
  if (LIVE.test(t) || ASKS_WEB.test(t)) return true;
  if (FILES.test(t)) return true;
  return NAMES_FILE.test(t) && ABOUT_FILE.test(t);
}

// ---- does the agent need to see the screen before its first step? ----
const SCREEN_VERB = new RegExp('^\\s*' + LEAD + '(?:click|double[- ]?click|right[- ]?click|tap|press|hit|scroll|select|highlight|drag|drop|type|paste|undo|redo|zoom|go back|go forward|refresh|reload|close|minimi[sz]e|maximi[sz]e|restore|snap|next|previous|play|pause|resume|skip|submit|fill(?: in| out)?|tick|check the box|uncheck|choose|pick|copy|cut|save|print|reply|forward|scroll)\\b', 'i');
const SCREEN_THING = /\b(?:the|a|an|my) (?:first|second|third|last|next|top|bottom) (?:one|result|video|link|item|tab|email|message|option|button)\b|\b(?:button|checkbox|drop-?down|menu|search (?:bar|box)|address bar|text box|field|scroll ?bar|dialog|pop-?up)\b/i;
// An ask that begins by going somewhere else, or by finding something out, does not need the screen as it is
// now, whatever it goes on to mention: "open Phone Link and press the call button" starts with opening Phone
// Link. Seen live 2026-12-25: that ask began with a screenshot of the window that happened to be in front.
const STARTS_ELSEWHERE = new RegExp('^\\s*' + LEAD + '(?:open(?: up)?|launch|start|go to|navigate to|visit|head to|take me to|search|google|look up|find|create|make|write|draft|compose|download|set|turn|switch|what|how much|how many|list|summari[sz]e|read|email|e-mail|message|remind|take a screenshot|lock|restart|shut ?down|mute|unmute)\\b', 'i');
function looksFirst(text) {
  const t = String(text || '').trim();
  if (!t) return true;
  if (ON_SCREEN_WORDS.test(t)) return true;
  if (STARTS_ELSEWHERE.test(t)) return false;
  return SCREEN_VERB.test(t) || SCREEN_THING.test(t);
}

// ---- a plain answer that says it cannot ----
// "I can't place a phone call from here." The answer is honest, and a dead end: the bubble then offers the
// same two ways forward as the agent's own "I cannot do that yet" (Teach me, Add to my list). Only the first
// sentence counts, and only for something asked to be DONE: "I can't see your screen" to a question is not it.
const CANT_SAID = /\bI\s+(?:can(?:'|’)?t|cannot|can not|am not able to|(?:a|')m unable to|am unable to|do(?:n(?:'|’)t| not) have (?:a way|the ability|any way) to)\b/i;
const ASKS_TO_KNOW = /^\s*(?:(?:hey|ok|okay|so|please|dash)[\s,]+)*(?:what|who|whom|whose|when|where|why|which|how|is|are|was|were|do|does|did|has|have|should|tell me (?:about|what|who|when|where|why|how)|explain|define|describe)\b/i;
function saysCannot(ask, reply) {
  const first = String(reply || '').trim().split(/(?<=[.!?])\s+/)[0] || '';
  return CANT_SAID.test(first) && !ASKS_TO_KNOW.test(String(ask || ''));
}

// ---- a plain answer that hands the ask to the agent ----
// The line added to the answer prompt, and the gate its streamed reply passes through. Until the first
// few characters show whether the reply is the hand-over mark, nothing is released, so "[NEED]" is never
// heard or seen. Everything else passes through untouched, in order, with at most one short hold.
// The second half was added after a live run on 2026-12-25: "call my mother on her phone" was answered in
// words ("I can't place phone calls…"), which is honest but a dead end. Handed over, the agent says the same
// thing and then offers Teach me and Add to my list.
const NEED_LINE = 'You have no tools in this reply and cannot look anything up or do anything on the PC. Never say you will do something ("I will check", "let me open"). If answering properly needs the internet (anything current: weather, news, prices, scores, recent events, what a web page says), the user\'s files or folders, or an action on their PC, reply with exactly [NEED] and nothing else, and DASH will use its tools for it. The same goes for any request to DO something rather than to say something ("call my mother", "book a room", "print this", "order lunch"): reply with exactly [NEED] even when you think it cannot be done, because DASH\'s tools decide that and then offer the user a way to teach it. A request for words is not that: an explanation, a definition, an opinion, a translation, a joke, a short piece of writing are yours to answer here.';
const NEED_RE = /^\s*\[\s*NEED\b[^\]]{0,40}\]?/i;
const COULD_BE_NEED = /^\s*(?:\[(?:\s*(?:N(?:E(?:E(?:D[^\]]{0,40})?)?)?)?)?)?$/i;
function needGate(onPiece) {
  let held = '', decided = false, need = false, all = '';
  const emit = (s) => { if (s && typeof onPiece === 'function') onPiece(s); };
  return {
    feed(piece) {
      const p = String(piece == null ? '' : piece);
      if (!p) return;
      all += p;
      if (decided) { if (!need) emit(p); return; }
      held += p;
      if (NEED_RE.test(held) && /\]/.test(held)) { decided = true; need = true; held = ''; return; }
      if (COULD_BE_NEED.test(held) && held.length < 60) return;            // still could be the mark: wait
      decided = true; const out = held; held = ''; emit(out);
    },
    // -> true when the whole reply was the hand-over mark
    end() {
      if (!decided) {
        decided = true;
        // The whole reply was the mark, or the start of it and nothing else (cut off by a short reply budget).
        if (NEED_RE.test(held) || (/^\s*\[\s*N/i.test(held) && COULD_BE_NEED.test(held))) need = true;
        else { const out = held; held = ''; emit(out); }
      }
      return need;
    },
    get need() { return need; },
    get text() { return all; },
  };
}
// The same decision for a reply that came back whole.
const isNeed = (text) => NEED_RE.test(String(text || '')) && String(text || '').replace(NEED_RE, '').trim().length < 12;

module.exports = { toolAsk, looksFirst, saysCannot, needGate, isNeed, NEED_LINE, NEED_RE };
