'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { format, freshState, isStop } = require('../companion/src/dictation');

const say = (...segs) => { let st = freshState(), out = ''; for (const s of segs) { const r = format(s, st); out += r.text; st = r.state; } return out; };

test('plain sentence is capitalised at the start', () => assert.equal(say('hello there'), 'Hello there'));
test('spoken comma and question mark', () => assert.equal(say('hello comma how are you question mark'), 'Hello, how are you?'));
test('engine punctuation stuck to a spoken mark is swallowed', () => assert.equal(say('Hello, comma, how are you? Question mark.'), 'Hello, how are you?'));
test('period and capital after it', () => assert.equal(say('this is one period this is two'), 'This is one. This is two'));
test('new line and new paragraph', () => {
  assert.equal(say('dear sam new line thanks new paragraph bye'), 'Dear sam\nThanks\n\nBye');
});
test('whisper period before new line is kept', () => assert.equal(say('Hello. New line. Next'), 'Hello.\nNext'));
test('segments join with a space and a capital after a sentence end', () => assert.equal(say('I went to the store.', 'then I came home'), 'I went to the store. Then I came home'));
test('segments join mid-sentence without a capital', () => assert.equal(say('I went to the store', 'and bought milk'), 'I went to the store and bought milk'));
test('a mark opening a segment hugs the previous word', () => assert.equal(say('hello', 'comma world'), 'Hello, world'));
test('new line segment alone then a capital', () => assert.equal(say('first', 'new line', 'second'), 'First\nSecond'));
test('fillers dropped', () => assert.equal(say('um so uh this works'), 'So this works'));
test('i becomes I', () => assert.equal(say("i think i'm done"), "I think I'm done"));
test('parentheses hug their words', () => assert.equal(say('call me open paren later close paren now'), 'Call me (later) now'));
test('quotes open and close', () => assert.equal(say('he said open quote hi close quote and left'), 'He said "hi" and left'));
test('ellipsis and exclamation', () => assert.equal(say('wait ellipsis really exclamation mark'), 'Wait… Really!'));
test('empty and filler-only text types nothing', () => { assert.equal(say(''), ''); assert.equal(say('um'), ''); });
test('stop phrases', () => { assert.ok(isStop('Stop dictation.')); assert.ok(isStop('stop listening')); assert.ok(!isStop('please stop dictation now thanks')); });
