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

// ---- something asked to be DONE, with a verb no rule knows ----
// "call my mother on her phone", "book the seminar room for Sunday", "cancel my three o'clock": not a question
// and not a how-to. Such an ask used to get "steps in words" (the guide's answer, with the guide switched off):
// DASH told the person how to do it themselves (seen live 2026-12-25). It is the agent's: it does it, or it
// says it cannot and offers to be taught. Judged by what the ask is NOT, since no list of verbs is ever complete.
//
// Two things make an ask one of these: its first word is a verb for something done in the world or on the PC
// ("call Mum", "install Zoom", "create a folder called Exams"), or it has the shape of an order: a word, then
// my / the / a / me / it… ("water the plants", "renew my library books"). Neither list is complete, and need
// not be: an ask both miss gets the answer in words it always got, and that answer offers Teach me when it
// says it cannot (saysCannot below).
// Never one of these: a question, a how-to, a statement ("my printer is broken", "the quiz went well"), a
// request for words ("explain…", "tell me…", "translate…"), a reaction ("sounds good", "love that idea").
const DO_LEAD = '(?:(?:hey|hi|hello|yo|ok|okay|so|um|uh|please|kindly|dash|can you|could you|would you|will you|can u|just|now|go ahead and|i want you to|i need you to|i\'d like you to|i would like you to|help me to|help me)[\\s,]+)*';
const DO_LEAD_RE = new RegExp('^\\s*' + DO_LEAD, 'i');
const POLITE = /^\s*(?:(?:hey|hi|hello|yo|ok|okay|so|um|uh|dash)[\s,]+)*(?:please|kindly|can you|could you|would you|will you|can u|i want you to|i need you to|i'd like you to|i would like you to|go ahead and)\b/i;
const ASKS_A_QUESTION = /^(?:what|who|whom|whose|when|where|why|which|how|is|are|was|were|am|do|does|did|has|have|had|should|shall|will|would|can|could|may|might|must)\b/i;
const NOT_A_REQUEST = /^(?:i|i'm|im|i've|i'll|i'd|it|it's|its|this|that|these|those|there|the|a|an|my|our|your|his|her|their|he|she|they|we|you|good (?:morning|afternoon|evening|night)|hello|hi|hey|thanks|thank you|bye|goodbye|ok|okay|yes|yeah|yep|no|nope|sure|cool|nice|great|wow|well|maybe|sorry|never ?mind)\b/i;
// Said, not asked: a reaction, a thought with its "I" dropped, a filler, a word that starts a clause.
const SAYS_NOT_ASKS = /^(?:love|like|hate|need|want|wish|hope|think|guess|suppose|feel|know|mean|see|bet|doubt|wonder|believe|remember|forgot|forget|got|getting|having|sounds|looks|seems|feels?|makes|works|depends|not|nothing|nobody|none|same|only|also|too|very|such|pretty|quite|really|oh|ah|hmm+|haha+|lol|oops|damn|wait|hold|let|lets|let's|one|two|three|all|both|either|neither|every|some|any|more|less|many|much|most|few|here|now|then|today|tomorrow|yesterday|tonight|later|soon|never|always|perhaps|probably|fine|right|alright|correct|wrong|true|false|good|bad|awesome|perfect|excellent|amazing|brilliant|interesting|funny|weird|strange|actually|honestly|finally|basically|literally|seriously|obviously|clearly|apparently|hopefully|luckily|sadly|anyway|anyways|btw|fyi|listen|man|dude|bro|guys|god|gosh|yay|ugh|meh|about|of|on|in|at|for|with|from|to|into|onto|over|under|and|or|but|if|while|because|since|as|than|also|plus|per|via|by|between|among|after|before|during|until|unless|though|although|whether|unlike|say|said|says)\b/i;
// Asked for words, not for a deed. ("Tell my class the quiz moved" is a deed; "tell me…" is words.)
const WORDS_VERB = /^(?:explain|describe|define|summari[sz]e|sum up|recap|translate|calculate|compute|convert|(?:tell|give|teach|quiz|test|ask) (?:me|us)|name|suggest|recommend|advise|help|answer|imagine|consider|compare|contrast|discuss|elaborate|clarify|simplify|rephrase|paraphrase|estimate|predict|solve|prove|derive|spell|pronounce|count|brainstorm|outline)\b/i;
// Said in passing, though it reads like an order.
const IN_PASSING = /^(?:take (?:it easy|care|your time)|get (?:well|lost|real)|make (?:sense|it stop)|leave (?:it|me alone)|drop it|hang on|come on|go on|shut up|screw (?:it|that)|bless you|excuse me|pardon me|beg your pardon|see you|catch you later|have a (?:good|nice|great|lovely) \w+|start (?:over|again)|keep (?:it up|going|up the good work))\b/i;
const DO_VERB = /^(?:call|phone|ring|dial|facetime|skype|whatsapp|print|scan|fax|install|uninstall|reinstall|update|upgrade|restart|reboot|run|launch|kill|quit|cancel|schedule|reschedule|postpone|reserve|buy|purchase|pay|renew|connect|disconnect|pair|unpair|sync|back ?up|restore|compress|zip|unzip|extract|eject|record|import|export|publish|invite|join|accept|decline|snooze|archive|unsubscribe|subscribe|register|enrol+|lock|unlock|fix|repair|clear|empty|wipe|reset|enable|disable|activate|deactivate|increase|decrease|raise|lower|dim|brighten|notify|announce|forward|transfer|track|locate|create|make|build|generate|draw|design|edit|crop|resize|rotate|merge|split|trim|duplicate|clone|encrypt|decrypt|protect|start|change|shut ?down|hibernate|log (?:out|off)|sign (?:out|off)|wake|look at)\b(?!\s+of\b)/i;
const OBJECT_NEXT = /^[a-z][a-z'-]*\s+(?:my|the|a|an|me|us|him|her|them|it|this|that|these|those|some|all|every|each|both|any|our|your|his|their|up|off|out|down)\b/i;
function doAsk(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 400 || HOWTO.test(t)) return false;
  const rest = t.replace(DO_LEAD_RE, '').trim();
  const words = rest.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  if (ASKS_A_QUESTION.test(rest) || NOT_A_REQUEST.test(rest) || SAYS_NOT_ASKS.test(rest) || WORDS_VERB.test(rest) || IN_PASSING.test(rest)) return false;
  // "call my mother?" after "can you" is a request; a bare "…?" is a question.
  if (/\?\s*$/.test(t) && !POLITE.test(t)) return false;
  return DO_VERB.test(rest) || (words.length >= 3 && OBJECT_NEXT.test(rest));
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

module.exports = { toolAsk, looksFirst, doAsk, saysCannot, needGate, isNeed, NEED_LINE, NEED_RE };
