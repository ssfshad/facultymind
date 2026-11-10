# Writes eval/data/intent-commands.json: 100 teacher commands with the intended intent.
# tag: clean | typo (typos / casual spelling) | banglish (Bangla in English letters).
# ambiguous=true: a reasonable teacher could mean either of two intents (reported, not scored).
# Synthetic and hand-written: no real data.  python eval/data/make-intent-commands.py
import json, os

C, T, B = 'clean', 'typo', 'banglish'
rows = [
 # SCHEDULE_QUERY
 ('What classes do I have today?', 'SCHEDULE_QUERY', C), ('show me my timetable for tomorrow', 'SCHEDULE_QUERY', C),
 ('wat is my next class', 'SCHEDULE_QUERY', T), ('aj amar koyta class ache?', 'SCHEDULE_QUERY', B),
 ('when is my ICE301 class this week', 'SCHEDULE_QUERY', C),
 # REMINDER_SET
 ('Remind me to submit the marks sheet by Thursday', 'REMINDER_SET', C), ('set a reminder for the faculty meeting at 3pm', 'REMINDER_SET', C),
 ('remind me tmrw to bring the question papers', 'REMINDER_SET', T), ('amake kal sokal 9 tay quiz er kotha mone koriye dio', 'REMINDER_SET', B),
 ('notify me 10 minutes before my next lecture', 'REMINDER_SET', C),
 # BLOOM_GENERATE
 ('Generate a lesson plan from this PDF', 'BLOOM_GENERATE', C), ('make a quiz from the uploaded chapter', 'BLOOM_GENERATE', C),
 ('genrate quiz questions from the syllabus pdf', 'BLOOM_GENERATE', T), ('ei pdf theke ekta lesson plan banao', 'BLOOM_GENERATE', B),
 ('create a 10 question test from my lecture notes file', 'BLOOM_GENERATE', C),
 # BLOOM_CLO_MAP
 ("Map my CLOs to Bloom's levels", 'BLOOM_CLO_MAP', C), ('which bloom level is CLO3: Design a database schema', 'BLOOM_CLO_MAP', C),
 ('suggest action verbs for my course outcomes', 'BLOOM_CLO_MAP', C), ('analize these CLOs and tell me if they match blooms taxonomy', 'BLOOM_CLO_MAP', T),
 ('amar CLO gula Bloom level e map koro', 'BLOOM_CLO_MAP', B),
 # SHADSYNC_QUERY
 ('What is the CLO attainment for ICE301?', 'SHADSYNC_QUERY', C), ('show PO attainment of ICE415', 'SHADSYNC_QUERY', C),
 ('how many students are below 60% in CLO3', 'SHADSYNC_QUERY', C), ('attendence of student Karim in ICE301', 'SHADSYNC_QUERY', T, True),
 ('ICE301 er CO2 attainment koto?', 'SHADSYNC_QUERY', B),
 # SHADSYNC_UPDATE
 ('Enter marks for ICE301 midterm', 'SHADSYNC_UPDATE', C), ("update attendance for today's class", 'SHADSYNC_UPDATE', C, True),
 ('i want to input quiz marks for section A', 'SHADSYNC_UPDATE', C), ('marks entry korbo ICE415 er jonno', 'SHADSYNC_UPDATE', B),
 ('record absent students for ICE301 lecture 5', 'SHADSYNC_UPDATE', C),
 # EMAIL_FETCH
 ('Any new emails?', 'EMAIL_FETCH', C), ('check my inbox', 'EMAIL_FETCH', C), ('refersh my emails', 'EMAIL_FETCH', T),
 ('email gula ekbar check koro', 'EMAIL_FETCH', B), ('sync emails', 'EMAIL_FETCH', C),
 # EMAIL_RULE
 ('Today only show me emails from the dean', 'EMAIL_RULE', C), ('ignore all emails from advertisements', 'EMAIL_RULE', C),
 ('only show student emails for the next hour', 'EMAIL_RULE', C), ('promotional email gula ignore koro', 'EMAIL_RULE', B),
 ('hide OTP emails from now on', 'EMAIL_RULE', C),
 # EMAIL_DRAFT
 ('Draft a reply to the last email from the department head', 'EMAIL_DRAFT', C), ('write an email to students about the quiz postponement', 'EMAIL_DRAFT', C),
 ('reply to this mail saying i will attend', 'EMAIL_DRAFT', C), ('drfat a polite email to decline the meeting', 'EMAIL_DRAFT', T),
 ('head er email er ekta reply likhe dao', 'EMAIL_DRAFT', B),
 # VAULT_SAVE
 ('Save this link: https://blc.example.edu', 'VAULT_SAVE', C), ('store my wifi password in the vault', 'VAULT_SAVE', C),
 ('save a note: midterm questions due Friday', 'VAULT_SAVE', C), ('ei file ta vault e save koro', 'VAULT_SAVE', B),
 ('add this document to my vault', 'VAULT_SAVE', C),
 # VAULT_SEARCH
 ('Find my saved notes about the midterm', 'VAULT_SEARCH', C), ('search the vault for the wifi password', 'VAULT_SEARCH', C),
 ('wher is the syllabus file i saved', 'VAULT_SEARCH', T), ('vault e amar notes khuje dao', 'VAULT_SEARCH', B),
 ('look up the link i saved for BLC', 'VAULT_SEARCH', C),
 # PORTAL_OPEN
 ('Open the DIU portal', 'PORTAL_OPEN', C), ('open BLC', 'PORTAL_OPEN', C), ('take me to the BLC website', 'PORTAL_OPEN', C),
 ('diu portal ta open koro', 'PORTAL_OPEN', B), ('launch the university portal', 'PORTAL_OPEN', C),
 # DIU_PORTAL_QUERY
 ('Who failed in ICE301 in the portal results?', 'DIU_PORTAL_QUERY', C), ('what is the grade distribution of my course', 'DIU_PORTAL_QUERY', C),
 ('show the average CT score', 'DIU_PORTAL_QUERY', C, True), ('how many students passed this semester', 'DIU_PORTAL_QUERY', C),
 ('result e ke ke fail korse?', 'DIU_PORTAL_QUERY', B),
 # DIU_PORTAL_NAV
 ('Open marks entry', 'DIU_PORTAL_NAV', C, True), ('go to attendance in the portal', 'DIU_PORTAL_NAV', C),
 ('show the result sheet', 'DIU_PORTAL_NAV', C), ('open course registration', 'DIU_PORTAL_NAV', C),
 ('portal er dashboard dekhao', 'DIU_PORTAL_NAV', B),
 # MODEL_SWITCH
 ('Switch to Gemini', 'MODEL_SWITCH', C), ('use GPT-4o from now on', 'MODEL_SWITCH', C), ('change the AI model to Claude', 'MODEL_SWITCH', C),
 ('swtich to the local model', 'MODEL_SWITCH', T), ('model ta gemini te change koro', 'MODEL_SWITCH', B),
 # MEMORY_STATUS
 ('How much have you learned about me?', 'MEMORY_STATUS', C), ('what have you learned so far', 'MEMORY_STATUS', C),
 ('show your memory stats', 'MEMORY_STATUS', C), ('tumi ki ki shikhecho?', 'MEMORY_STATUS', B), ("how's your self learning going", 'MEMORY_STATUS', C),
 # DATA_ADD
 ('Add a new student Rahim to ICE301', 'DATA_ADD', C), ('create a new course ICE450', 'DATA_ADD', C),
 ('add a class on Sunday 10am for ICE301', 'DATA_ADD', C), ('notun student add koro Karim', 'DATA_ADD', B),
 ('add a new rule to ignore spam emails', 'DATA_ADD', C, True),
 # DATA_EDIT
 ('Change the name of student S004 to Rahman', 'DATA_EDIT', C), ('modify my Sunday class time to 11am', 'DATA_EDIT', C),
 ('updte the marks of Karim in midterm to 18', 'DATA_EDIT', T, True), ('student er naam ta change kore dao', 'DATA_EDIT', B),
 ('edit the ICE301 section to B', 'DATA_EDIT', C),
 # DATA_DELETE
 ('Delete student Rahim from ICE301', 'DATA_DELETE', C), ('remove the course ICE205', 'DATA_DELETE', C),
 ('clear the spam email rule', 'DATA_DELETE', C, True), ('student ta delete kore dao', 'DATA_DELETE', B), ('delete my Sunday class', 'DATA_DELETE', C),
 # GENERAL_CHAT
 ('Hello, how are you?', 'GENERAL_CHAT', C), ("explain what Bloom's taxonomy is", 'GENERAL_CHAT', C), ('what is the capital of Bangladesh', 'GENERAL_CHAT', C),
 ('thanks for your help', 'GENERAL_CHAT', C), ('ki khobor?', 'GENERAL_CHAT', B),
]
items = []
for i, r in enumerate(rows, 1):
    d = {'id': f'cmd-{i:03d}', 'text': r[0], 'intent': r[1], 'tag': r[2]}
    if len(r) > 3 and r[3]:
        d['ambiguous'] = True
    items.append(d)
assert len(items) == 100, len(items)
with open(os.path.join(os.path.dirname(__file__), 'intent-commands.json'), 'w', encoding='utf8') as f:
    json.dump(items, f, indent=1, ensure_ascii=False)
    f.write('\n')
from collections import Counter
print(len(items), 'commands;', dict(Counter(x['tag'] for x in items)), '; ambiguous:', sum(1 for x in items if x.get('ambiguous')))
