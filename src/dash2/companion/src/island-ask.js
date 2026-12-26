'use strict';
// ISLAND-VOICE (Shad, 2026-12-26): "go to island mode", "island mode", "exit island mode". The switch by voice only knew
// "turn on island mode". The whole order only, so "go to the island hotel website" is never a switch.
const LEAD = /^\W*(?:(?:hey|ok|okay|so|please|dash|now|can you|could you)[,\s]+)*/i;
const TAIL = /(?:[,\s]+(?:please|now|dash))*\W*$/i;
// "Ireland mode", "I land mode", "highland mode" are how it can come out of the speech model.
const ISLAND = '(?:island|islands|ireland|irelands|i ?land|eye ?land|highland|iceland)';
const MODE = '(?:mode|mood|mod|bar|view)';
const IT = '(?:(?:it|yourself|dash)\\s+)?(?:in\\s?to|to|in|on)?\\s*(?:the\\s+|an?\\s+|your\\s+)?';
const ON = new RegExp('^(?:(?:go|switch|change|move|get|turn|put|open|start|enter|show|use|activate|enable)\\s+' + IT + ')?' + ISLAND + '\\s+' + MODE + '(?:\\s+on)?$', 'i');
const TURN_ON = new RegExp('^(?:turn|switch)\\s+on\\s+(?:the\\s+)?' + ISLAND + '(?:\\s+' + MODE + ')?$', 'i');
const OFF = new RegExp('^(?:(?:exit|leave|close|stop|quit|disable|deactivate|end|(?:turn|switch)\\s+off|(?:get|come|go)\\s+out\\s+of)\\s+(?:the\\s+)?' + ISLAND + '(?:\\s+' + MODE + ')?|' + ISLAND + '\\s+' + MODE + '\\s+off|(?:(?:go|switch|change)\\s+(?:back\\s+)?to\\s+)?free\\s+mode)$', 'i');

/** true = island mode on, false = off, null = not about it. */
function islandAsk(text) {
  const t = String(text || '').replace(LEAD, '').replace(TAIL, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 60) return null;
  if (OFF.test(t)) return false;
  return ON.test(t) || TURN_ON.test(t) ? true : null;
}

module.exports = { islandAsk };
