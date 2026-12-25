'use strict';

/**
 * syllabus-mapper.js — Macro Syllabus Alignment Engine
 *
 * Ingests a Course Profile document (DOCX/PDF), extracts:
 *   - Course Outcomes (COs) — what the professor says students will achieve
 *   - Weekly syllabus topics — what is actually taught week by week
 *
 * Then checks every CO, deterministically (no AI, no vectors):
 *   1. measurable: the CO is not built on a vague verb ("understand", "be familiar with")
 *   2. covered: some week of the plan teaches its subject (word and stem overlap between the
 *      CO's subject words and EVERY week's topics; BUG-SY2: this was never checked)
 *   3. level: the CO's verb is not two or more Bloom levels below what the weeks that teach it
 *      expect (week levels from the DOMAIN_TOPIC_MATRIX)
 * Each CO gets a status (ALIGNED, GAP, NOT_EVALUATED) and each problem a gap:
 *   NON_MEASURABLE_VERB, NOT_COVERED, LEVEL_MISMATCH.
 * AI is only used to read the document (local model; OpenRouter only if the teacher chose it).
 *
 * This is the "Syllabus Doctor" — it catches CO statements that were copied
 * from a different course or written without checking the actual content.
 */

const { BLOOMS_VERBS, BLOOMS_NAMES } = require('../../prompts/templates/blooms-verbs');
const { VERB_INDEX, toBaseForm, classifyQuestion } = require('./clo-mapper-fast');
const { isNoiseCell, unitLabel, UNIT_LABEL_RE } = require('../../prompts/templates/syllabus-extractor');

// ── Domain-Topic-to-Cognitive-Level Matrix ────────────────────────────────────
// Maps topic keywords found in weekly syllabus content to the expected
// Bloom's level and suggested action verbs.
//
// Rules:
// - Keys are lowercase substrings to match against weekly topic text
// - More specific keys take priority over general ones
// - Covers Electrical Engineering, ICT, CS, and Mobile App Dev domains
const DOMAIN_TOPIC_MATRIX = {
  // ── Electrical Engineering ────────────────────────────────────────────────
  'nodal analysis':        { level: 'C4', verbs: ['analyze', 'calculate', 'formulate', 'differentiate'] },
  'mesh analysis':         { level: 'C4', verbs: ['analyze', 'calculate', 'formulate'] },
  'supermesh':             { level: 'C4', verbs: ['analyze', 'calculate', 'formulate'] },
  'supernode':             { level: 'C4', verbs: ['analyze', 'calculate', 'formulate'] },
  'thevenin':              { level: 'C4', verbs: ['analyze', 'simplify', 'calculate'] },
  'norton':                { level: 'C4', verbs: ['analyze', 'simplify', 'calculate'] },
  'superposition':         { level: 'C4', verbs: ['analyze', 'evaluate', 'calculate'] },
  'maximum power transfer':{ level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'delta-wye':             { level: 'C3', verbs: ['apply', 'convert', 'calculate'] },
  'delta wye':             { level: 'C3', verbs: ['apply', 'convert', 'calculate'] },
  'wye-delta':             { level: 'C3', verbs: ['apply', 'convert', 'calculate'] },
  'three-phase':           { level: 'C4', verbs: ['analyze', 'calculate', 'formulate'] },
  'three phase':           { level: 'C4', verbs: ['analyze', 'calculate', 'formulate'] },
  'kirchhoff':             { level: 'C3', verbs: ['apply', 'solve', 'calculate'] },
  'ohm\'s law':            { level: 'C2', verbs: ['explain', 'describe', 'interpret'] },
  'circuit element':       { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'passive element':       { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'ac circuit':            { level: 'C4', verbs: ['analyze', 'calculate', 'formulate'] },
  'phasor':                { level: 'C4', verbs: ['analyze', 'calculate', 'apply'] },
  'impedance':             { level: 'C4', verbs: ['calculate', 'analyze', 'apply'] },
  'resonance':             { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'transformer':           { level: 'C3', verbs: ['apply', 'calculate', 'demonstrate'] },
  'op-amp':                { level: 'C3', verbs: ['apply', 'implement', 'design'] },
  'diode':                 { level: 'C3', verbs: ['apply', 'analyze', 'calculate'] },
  'transistor':            { level: 'C4', verbs: ['analyze', 'design', 'calculate'] },

  // ── Digital Logic / Computer Architecture ─────────────────────────────────
  'finite automata':       { level: 'C6', verbs: ['design', 'construct', 'formulate'] },
  'dfa':                   { level: 'C6', verbs: ['design', 'construct', 'formulate'] },
  'nfa':                   { level: 'C6', verbs: ['design', 'construct', 'formulate'] },
  'regular expression':    { level: 'C3', verbs: ['apply', 'construct', 'implement'] },
  'context-free grammar':  { level: 'C4', verbs: ['analyze', 'construct', 'differentiate'] },
  'turing machine':        { level: 'C6', verbs: ['design', 'construct', 'formulate'] },
  'boolean algebra':       { level: 'C3', verbs: ['apply', 'simplify', 'solve'] },
  'logic gate':            { level: 'C3', verbs: ['implement', 'apply', 'construct'] },
  'flip-flop':             { level: 'C3', verbs: ['implement', 'apply', 'design'] },
  'flip flop':             { level: 'C3', verbs: ['implement', 'apply', 'design'] },
  'interrupt':             { level: 'C2', verbs: ['explain', 'describe', 'distinguish'] },
  'memory management':     { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'cache memory':          { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'cache':                 { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'pipeline':              { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'virtual memory':        { level: 'C4', verbs: ['analyze', 'explain', 'evaluate'] },
  // ── Digital Electronics (expanded) ────────────────────────────────────────
  'numbering system':      { level: 'C1', verbs: ['identify', 'list', 'describe'] },
  'number system':         { level: 'C1', verbs: ['identify', 'list', 'describe'] },
  'conversion method':     { level: 'C2', verbs: ['explain', 'convert', 'demonstrate'] },
  'universal gate':        { level: 'C3', verbs: ['implement', 'apply', 'construct'] },
  'compound logic':        { level: 'C3', verbs: ['implement', 'apply', 'construct'] },
  'truth table':           { level: 'C3', verbs: ['construct', 'apply', 'implement'] },
  'sop':                   { level: 'C3', verbs: ['apply', 'implement', 'design'] },
  'sum of products':       { level: 'C3', verbs: ['apply', 'implement', 'design'] },
  'pos':                   { level: 'C3', verbs: ['apply', 'implement', 'design'] },
  'product of sums':       { level: 'C3', verbs: ['apply', 'implement', 'design'] },
  'adder':                 { level: 'C3', verbs: ['implement', 'design', 'construct'] },
  'programmable logic':    { level: 'C3', verbs: ['implement', 'apply', 'design'] },
  'register':              { level: 'C3', verbs: ['implement', 'design', 'apply'] },
  'cmos':                  { level: 'C4', verbs: ['analyze', 'design', 'implement'] },
  'nmos':                  { level: 'C4', verbs: ['analyze', 'design', 'calculate'] },
  'pmos':                  { level: 'C4', verbs: ['analyze', 'design', 'calculate'] },
  'inverter':              { level: 'C3', verbs: ['implement', 'design', 'calculate'] },
  'rom':                   { level: 'C2', verbs: ['describe', 'classify', 'compare'] },
  'ram':                   { level: 'C3', verbs: ['implement', 'design', 'compare'] },
  'eprom':                 { level: 'C2', verbs: ['describe', 'classify', 'compare'] },
  'eeprom':                { level: 'C2', verbs: ['describe', 'classify', 'compare'] },
  'memory organization':   { level: 'C2', verbs: ['describe', 'classify', 'explain'] },
  'memory system':         { level: 'C2', verbs: ['describe', 'classify', 'explain'] },
  'secondary memory':      { level: 'C2', verbs: ['describe', 'classify', 'compare'] },
  'rise time':             { level: 'C4', verbs: ['calculate', 'analyze', 'evaluate'] },
  'fall time':             { level: 'C4', verbs: ['calculate', 'analyze', 'evaluate'] },
  'power calculation':     { level: 'C4', verbs: ['calculate', 'analyze', 'evaluate'] },
  'dynamic power':         { level: 'C4', verbs: ['calculate', 'analyze', 'evaluate'] },
  'static power':          { level: 'C4', verbs: ['calculate', 'analyze', 'evaluate'] },
  'converter':             { level: 'C3', verbs: ['design', 'implement', 'apply'] },
  'falstad':               { level: 'C3', verbs: ['design', 'implement', 'simulate'] },

  // ── Networking / Communication ────────────────────────────────────────────
  'tcp/ip':                { level: 'C2', verbs: ['explain', 'describe', 'classify'] },
  'osi model':             { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'iso/osi':               { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'ip addressing':         { level: 'C3', verbs: ['apply', 'calculate', 'configure'] },
  'ipv4':                  { level: 'C3', verbs: ['apply', 'calculate', 'configure'] },
  'ipv6':                  { level: 'C3', verbs: ['apply', 'configure', 'implement'] },
  'subnet':                { level: 'C3', verbs: ['calculate', 'apply', 'configure'] },
  'network topology':      { level: 'C2', verbs: ['describe', 'classify', 'compare'] },
  'topology':              { level: 'C2', verbs: ['describe', 'classify', 'identify'] },
  'lan':                   { level: 'C2', verbs: ['describe', 'classify', 'explain'] },
  'wan':                   { level: 'C2', verbs: ['describe', 'classify', 'explain'] },
  'network hardware':      { level: 'C2', verbs: ['describe', 'identify', 'classify'] },
  'http':                  { level: 'C2', verbs: ['explain', 'describe', 'classify'] },
  'ftp':                   { level: 'C2', verbs: ['explain', 'describe', 'classify'] },
  'routing':               { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'multiplexing':          { level: 'C3', verbs: ['apply', 'calculate', 'implement'] },
  'modulation':            { level: 'C3', verbs: ['apply', 'calculate', 'implement'] },
  'error detection':       { level: 'C3', verbs: ['apply', 'calculate', 'implement'] },
  'error correction':      { level: 'C3', verbs: ['apply', 'calculate', 'implement'] },
  'hamming code':          { level: 'C3', verbs: ['apply', 'calculate', 'implement'] },
  'crc':                   { level: 'C3', verbs: ['apply', 'calculate', 'compute'] },
  'cryptography':          { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  // Extended networking (Computer Networks / ETE courses)
  'ethernet':              { level: 'C2', verbs: ['describe', 'explain', 'identify'] },
  'vlan':                  { level: 'C3', verbs: ['configure', 'implement', 'apply'] },
  'vlsm':                  { level: 'C3', verbs: ['calculate', 'apply', 'design'] },
  'configuration':         { level: 'C3', verbs: ['configure', 'implement', 'apply'] },
  'configuring':           { level: 'C3', verbs: ['configure', 'implement', 'apply'] },
  'switch':                { level: 'C3', verbs: ['configure', 'implement', 'manage'] },
  'router':                { level: 'C3', verbs: ['configure', 'implement', 'manage'] },
  'dhcp':                  { level: 'C2', verbs: ['explain', 'configure', 'describe'] },
  'dns':                   { level: 'C2', verbs: ['explain', 'describe', 'configure'] },
  'nat':                   { level: 'C3', verbs: ['configure', 'apply', 'implement'] },
  'firewall':              { level: 'C4', verbs: ['analyze', 'configure', 'evaluate'] },
  'wireless':              { level: 'C3', verbs: ['configure', 'implement', 'apply'] },
  'switching':             { level: 'C3', verbs: ['configure', 'implement', 'apply'] },
  'frame relay':           { level: 'C3', verbs: ['configure', 'apply', 'implement'] },
  'network layer':         { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'transport layer':       { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'application layer':     { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'data link':             { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'physical layer':        { level: 'C2', verbs: ['describe', 'explain', 'identify'] },
  'network security':      { level: 'C4', verbs: ['analyze', 'evaluate', 'implement'] },
  'access control':        { level: 'C3', verbs: ['implement', 'configure', 'apply'] },
  'bandwidth':             { level: 'C2', verbs: ['calculate', 'describe', 'explain'] },
  'protocol':              { level: 'C2', verbs: ['describe', 'explain', 'classify'] },
  'socket':                { level: 'C3', verbs: ['implement', 'apply', 'develop'] },
  'network programming':   { level: 'C3', verbs: ['implement', 'develop', 'apply'] },

  // ── Software Engineering / Programming ───────────────────────────────────
  'design pattern':        { level: 'C6', verbs: ['design', 'construct', 'formulate'] },
  'object-oriented':       { level: 'C3', verbs: ['implement', 'apply', 'demonstrate'] },
  'data structure':        { level: 'C3', verbs: ['implement', 'apply', 'construct'] },
  'algorithm':             { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'sorting':               { level: 'C3', verbs: ['implement', 'apply', 'analyze'] },
  'searching':             { level: 'C3', verbs: ['implement', 'apply', 'analyze'] },
  'complexity':            { level: 'C4', verbs: ['analyze', 'evaluate', 'calculate'] },
  'database':              { level: 'C3', verbs: ['implement', 'design', 'apply'] },
  'sql':                   { level: 'C3', verbs: ['implement', 'apply', 'construct'] },
  'normalization':         { level: 'C4', verbs: ['analyze', 'evaluate', 'apply'] },
  'software testing':      { level: 'C5', verbs: ['evaluate', 'critique', 'appraise'] },
  'agile':                 { level: 'C3', verbs: ['apply', 'implement', 'demonstrate'] },

  // ── Mobile / Flutter ─────────────────────────────────────────────────────
  'flutter':               { level: 'C3', verbs: ['implement', 'apply', 'develop'] },
  'state management':      { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'api integration':       { level: 'C3', verbs: ['implement', 'apply', 'develop'] },
  'authentication':        { level: 'C3', verbs: ['implement', 'apply', 'design'] },
  'ui design':             { level: 'C6', verbs: ['design', 'create', 'construct'] },

  // ── AI / Machine Learning / Expert Systems ────────────────────────────────
  'neural network':        { level: 'C3', verbs: ['implement', 'design', 'compare'] },
  'perceptron':            { level: 'C3', verbs: ['implement', 'design', 'compare'] },
  'back propagation':      { level: 'C3', verbs: ['implement', 'design', 'compare'] },
  'backpropagation':       { level: 'C3', verbs: ['implement', 'design', 'compare'] },
  'activation function':   { level: 'C3', verbs: ['implement', 'apply', 'compare'] },
  'deep learning':         { level: 'C4', verbs: ['analyze', 'evaluate', 'design'] },
  'convolutional':         { level: 'C4', verbs: ['analyze', 'design', 'implement'] },
  'recurrent neural':      { level: 'C4', verbs: ['analyze', 'design', 'implement'] },
  'reinforcement learning':{ level: 'C4', verbs: ['analyze', 'evaluate', 'design'] },
  'supervised learning':   { level: 'C3', verbs: ['implement', 'apply', 'compare'] },
  'unsupervised learning': { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'classification':        { level: 'C3', verbs: ['implement', 'apply', 'compare'] },
  'regression':            { level: 'C3', verbs: ['implement', 'apply', 'calculate'] },
  'clustering':            { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'fuzzy logic':           { level: 'C3', verbs: ['apply', 'implement', 'design'] },
  'expert system':         { level: 'C3', verbs: ['design', 'implement', 'apply'] },
  'knowledge base':        { level: 'C3', verbs: ['design', 'implement', 'construct'] },
  'inference':             { level: 'C4', verbs: ['analyze', 'evaluate', 'derive'] },
  'intelligent agent':     { level: 'C3', verbs: ['design', 'implement', 'apply'] },
  'search strategy':       { level: 'C3', verbs: ['implement', 'apply', 'analyze'] },   // S5: keys are whole words now ("strategies" via the plural rule)
  'heuristic':             { level: 'C4', verbs: ['analyze', 'evaluate', 'apply'] },
  'alpha-beta':            { level: 'C4', verbs: ['analyze', 'evaluate', 'implement'] },
  'alpha beta':            { level: 'C4', verbs: ['analyze', 'evaluate', 'implement'] },
  'game tree':             { level: 'C4', verbs: ['analyze', 'evaluate', 'construct'] },
  'constraint satisfaction':{ level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'first order logic':     { level: 'C4', verbs: ['analyze', 'formulate', 'evaluate'] },
  'propositional logic':   { level: 'C3', verbs: ['apply', 'construct', 'evaluate'] },
  'bayes':                 { level: 'C4', verbs: ['analyze', 'calculate', 'apply'] },
  'probabilistic reasoning':{ level: 'C4', verbs: ['analyze', 'evaluate', 'calculate'] },
  'decision tree':         { level: 'C3', verbs: ['implement', 'apply', 'construct'] },
  'genetic algorithm':     { level: 'C4', verbs: ['analyze', 'design', 'implement'] },
  'natural language':      { level: 'C4', verbs: ['analyze', 'design', 'implement'] },
  'computer vision':       { level: 'C4', verbs: ['analyze', 'design', 'implement'] },
  'matlab':                { level: 'C3', verbs: ['implement', 'design', 'simulate'] },
  'mcculloch':             { level: 'C3', verbs: ['implement', 'design', 'compare'] },
  'wumpus':                { level: 'C3', verbs: ['implement', 'apply', 'analyze'] },
  'art neural':            { level: 'C3', verbs: ['implement', 'design', 'simulate'] },

  // ── Basic Sciences (Math, Physics, Chemistry) ───────────────────────────
  'calculus':              { level: 'C3', verbs: ['calculate', 'derive', 'solve'] },
  'differential equation': { level: 'C3', verbs: ['calculate', 'solve', 'apply'] },
  'linear algebra':        { level: 'C3', verbs: ['compute', 'solve', 'apply'] },
  'probability':           { level: 'C4', verbs: ['analyze', 'calculate', 'predict'] },
  'statistics':            { level: 'C4', verbs: ['analyze', 'interpret', 'calculate'] },
  'quantum mechanics':     { level: 'C4', verbs: ['analyze', 'calculate', 'derive'] },
  'thermodynamics':        { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'kinematics':            { level: 'C3', verbs: ['calculate', 'apply', 'solve'] },
  'organic chemistry':     { level: 'C4', verbs: ['analyze', 'synthesize', 'differentiate'] },
  'chemical kinetics':     { level: 'C4', verbs: ['analyze', 'calculate', 'determine'] },

  // ── Humanities, Literature & Social Sciences ────────────────────────────
  'literature':            { level: 'C4', verbs: ['analyze', 'interpret', 'critique'] },
  'poetry':                { level: 'C5', verbs: ['critique', 'interpret', 'evaluate'] },
  'historical analysis':   { level: 'C4', verbs: ['analyze', 'compare', 'evaluate'] },
  'philosophy':            { level: 'C5', verbs: ['evaluate', 'argue', 'critique'] },
  'ethics':                { level: 'C5', verbs: ['evaluate', 'judge', 'defend'] },
  'sociology':             { level: 'C4', verbs: ['analyze', 'examine', 'compare'] },
  'psychology':            { level: 'C4', verbs: ['analyze', 'evaluate', 'explain'] },
  'cognitive behavior':    { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'anthropology':          { level: 'C4', verbs: ['analyze', 'compare', 'examine'] },
  'political science':     { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },

  // ── Education & Teaching (B.Ed / M.Ed) ──────────────────────────────────
  'pedagogy':              { level: 'C4', verbs: ['analyze', 'apply', 'evaluate'] },
  'curriculum design':     { level: 'C6', verbs: ['design', 'develop', 'construct'] },
  'lesson planning':       { level: 'C6', verbs: ['design', 'formulate', 'prepare'] },
  'student assessment':    { level: 'C5', verbs: ['evaluate', 'assess', 'measure'] },
  'inclusive education':   { level: 'C4', verbs: ['analyze', 'evaluate', 'implement'] },
  'classroom management':  { level: 'C3', verbs: ['implement', 'apply', 'manage'] },

  // ── Architecture & Civil Engineering ────────────────────────────────────
  'urban planning':        { level: 'C6', verbs: ['design', 'develop', 'plan'] },
  'structural analysis':   { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'auto cad':              { level: 'C3', verbs: ['draft', 'design', 'implement'] },
  'autocad':               { level: 'C3', verbs: ['draft', 'design', 'implement'] },
  'building materials':    { level: 'C2', verbs: ['describe', 'classify', 'select'] },
  'fluid mechanics':       { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'surveying':             { level: 'C3', verbs: ['conduct', 'measure', 'apply'] },

  // ── Media, Journalism & Fine Arts ───────────────────────────────────────
  'journalism':            { level: 'C4', verbs: ['investigate', 'analyze', 'report'] },
  'mass communication':    { level: 'C4', verbs: ['analyze', 'evaluate', 'examine'] },
  'creative writing':      { level: 'C6', verbs: ['compose', 'create', 'draft'] },
  'graphic design':        { level: 'C6', verbs: ['design', 'create', 'construct'] },
  'film production':       { level: 'C6', verbs: ['produce', 'direct', 'design'] },

  // ── Agriculture & Environmental Science ─────────────────────────────────
  'agronomy':              { level: 'C3', verbs: ['apply', 'manage', 'implement'] },
  'soil science':          { level: 'C4', verbs: ['analyze', 'evaluate', 'test'] },
  'plant breeding':        { level: 'C5', verbs: ['evaluate', 'select', 'develop'] },
  'pest management':       { level: 'C4', verbs: ['analyze', 'formulate', 'control'] },
  'horticulture':          { level: 'C3', verbs: ['cultivate', 'apply', 'manage'] },
  'climate change':        { level: 'C4', verbs: ['analyze', 'evaluate', 'predict'] },
  'sustainability':        { level: 'C5', verbs: ['evaluate', 'assess', 'propose'] },
  'ecology':               { level: 'C4', verbs: ['analyze', 'examine', 'compare'] },
  'hydrology':             { level: 'C4', verbs: ['analyze', 'measure', 'calculate'] },
  'animal husbandry':      { level: 'C3', verbs: ['manage', 'apply', 'implement'] },

  // ── Commerce, Business & Economics ──────────────────────────────────────
  'corporate finance':     { level: 'C4', verbs: ['analyze', 'evaluate', 'calculate'] },
  'macroeconomics':        { level: 'C4', verbs: ['analyze', 'evaluate', 'predict'] },
  'microeconomics':        { level: 'C4', verbs: ['analyze', 'differentiate', 'evaluate'] },
  'accounting':            { level: 'C3', verbs: ['prepare', 'calculate', 'apply'] },
  'auditing':              { level: 'C5', verbs: ['evaluate', 'assess', 'verify'] },
  'marketing strategy':    { level: 'C6', verbs: ['design', 'formulate', 'develop'] },
  'consumer behavior':     { level: 'C4', verbs: ['analyze', 'examine', 'evaluate'] },
  'supply chain':          { level: 'C4', verbs: ['analyze', 'optimize', 'evaluate'] },
  'human resources':       { level: 'C4', verbs: ['analyze', 'manage', 'evaluate'] },
  'entrepreneurship':      { level: 'C6', verbs: ['create', 'design', 'formulate'] },
  'business law':          { level: 'C4', verbs: ['analyze', 'interpret', 'apply'] },

  // ── Pure Sciences ───────────────────────────────────────────────────────
  'genetics':              { level: 'C4', verbs: ['analyze', 'predict', 'evaluate'] },
  'molecular biology':     { level: 'C4', verbs: ['analyze', 'differentiate', 'examine'] },
  'microbiology':          { level: 'C4', verbs: ['analyze', 'identify', 'classify'] },
  'biochemistry':          { level: 'C4', verbs: ['analyze', 'explain', 'evaluate'] },
  'spectroscopy':          { level: 'C4', verbs: ['analyze', 'interpret', 'determine'] },
  'electromagnetism':      { level: 'C4', verbs: ['analyze', 'calculate', 'apply'] },

  // ── Social Sciences ─────────────────────────────────────────────────────
  'cognitive psychology':  { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'abnormal psychology':   { level: 'C4', verbs: ['analyze', 'diagnose', 'evaluate'] },
  'sociological theory':   { level: 'C4', verbs: ['analyze', 'compare', 'critique'] },
  'political theory':      { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'international relations':{ level: 'C4', verbs: ['analyze', 'evaluate', 'assess'] },
  'public policy':         { level: 'C5', verbs: ['evaluate', 'formulate', 'critique'] },
  'qualitative research':  { level: 'C4', verbs: ['analyze', 'conduct', 'evaluate'] },
  'quantitative research': { level: 'C4', verbs: ['analyze', 'calculate', 'interpret'] },

  // ── Arts, Humanities & Literature ───────────────────────────────────────
  'literary criticism':    { level: 'C5', verbs: ['critique', 'evaluate', 'analyze'] },
  'art history':           { level: 'C4', verbs: ['analyze', 'compare', 'critique'] },
  'linguistics':           { level: 'C4', verbs: ['analyze', 'differentiate', 'classify'] },
  'phonetics':             { level: 'C3', verbs: ['transcribe', 'apply', 'analyze'] },

  // ── Public Health & Medicine ────────────────────────────────────────────
  'epidemiology':          { level: 'C4', verbs: ['analyze', 'investigate', 'evaluate'] },
  'biostatistics':         { level: 'C4', verbs: ['analyze', 'calculate', 'interpret'] },
  'anatomy':               { level: 'C1', verbs: ['identify', 'describe', 'list'] },
  'physiology':            { level: 'C2', verbs: ['explain', 'describe', 'summarize'] },
  'pharmacology':          { level: 'C4', verbs: ['analyze', 'evaluate', 'apply'] },
  'pathology':             { level: 'C4', verbs: ['analyze', 'diagnose', 'identify'] },
  'global health':         { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'health promotion':      { level: 'C6', verbs: ['design', 'develop', 'implement'] },

  // ── Law & Legal Studies ─────────────────────────────────────────────────
  'constitutional law':    { level: 'C4', verbs: ['analyze', 'interpret', 'evaluate'] },
  'criminal law':          { level: 'C4', verbs: ['analyze', 'differentiate', 'interpret'] },
  'contract law':          { level: 'C4', verbs: ['analyze', 'draft', 'interpret'] },
  'jurisprudence':         { level: 'C5', verbs: ['evaluate', 'critique', 'argue'] },
  'torts':                 { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'human rights':          { level: 'C4', verbs: ['analyze', 'advocate', 'evaluate'] },
  'penal code':            { level: 'C4', verbs: ['analyze', 'interpret', 'apply'] },
  'contract act':          { level: 'C4', verbs: ['analyze', 'interpret', 'draft'] },
  'company law':           { level: 'C4', verbs: ['analyze', 'interpret', 'apply'] },
  'family law':            { level: 'C4', verbs: ['analyze', 'interpret', 'evaluate'] },
  'labor law':             { level: 'C4', verbs: ['analyze', 'interpret', 'apply'] },
  'law of torts':          { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'code of civil procedure': { level: 'C3', verbs: ['apply', 'demonstrate', 'draft'] },
  'code of criminal':      { level: 'C3', verbs: ['apply', 'demonstrate', 'draft'] },

  // ── Modern Tech, DevOps & Emerging ──────────────────────────────────────
  'cloud computing':       { level: 'C4', verbs: ['analyze', 'deploy', 'evaluate'] },
  'devops':                { level: 'C4', verbs: ['analyze', 'implement', 'automate'] },
  'cybersecurity':         { level: 'C4', verbs: ['analyze', 'evaluate', 'secure'] },
  'blockchain':            { level: 'C4', verbs: ['analyze', 'implement', 'evaluate'] },
  'internet of things':    { level: 'C4', verbs: ['analyze', 'design', 'implement'] },
  'data science':          { level: 'C4', verbs: ['analyze', 'model', 'evaluate'] },

  // ── Advanced Engineering ────────────────────────────────────────────────
  'fluid dynamics':        { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'solid mechanics':       { level: 'C4', verbs: ['analyze', 'calculate', 'determine'] },
  'aerodynamics':          { level: 'C4', verbs: ['analyze', 'calculate', 'predict'] },
  'robotics':              { level: 'C6', verbs: ['design', 'build', 'program'] },
  'mechatronics':          { level: 'C6', verbs: ['design', 'integrate', 'implement'] },
  'finite element':        { level: 'C4', verbs: ['analyze', 'simulate', 'calculate'] },
  'control systems':       { level: 'C4', verbs: ['analyze', 'design', 'evaluate'] },
  'mass transfer':         { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'geotechnical':          { level: 'C4', verbs: ['analyze', 'assess', 'calculate'] },

  // ── Advanced Computer Science ───────────────────────────────────────────
  'human computer interaction': { level: 'C6', verbs: ['design', 'evaluate', 'prototype'] },
  'natural language processing':{ level: 'C4', verbs: ['analyze', 'implement', 'train'] },
  'computer graphics':     { level: 'C6', verbs: ['design', 'render', 'implement'] },
  'compiler design':       { level: 'C6', verbs: ['design', 'construct', 'implement'] },
  'operating system':      { level: 'C4', verbs: ['analyze', 'implement', 'manage'] },
  'distributed system':    { level: 'C4', verbs: ['analyze', 'design', 'evaluate'] },
  'data mining':           { level: 'C4', verbs: ['analyze', 'extract', 'evaluate'] },

  // ── Nursing & Allied Health ─────────────────────────────────────────────
  'nursing care':          { level: 'C3', verbs: ['administer', 'implement', 'manage'] },
  'midwifery':             { level: 'C3', verbs: ['assist', 'manage', 'monitor'] },
  'kinesiology':           { level: 'C4', verbs: ['analyze', 'assess', 'evaluate'] },
  'nutrition':             { level: 'C4', verbs: ['analyze', 'formulate', 'evaluate'] },
  'dietetics':             { level: 'C6', verbs: ['design', 'formulate', 'prescribe'] },
  'pharmacokinetics':      { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'pediatrics':            { level: 'C4', verbs: ['analyze', 'diagnose', 'assess'] },
  'physiotherapy':         { level: 'C3', verbs: ['apply', 'treat', 'rehabilitate'] },

  // ── Advanced Mathematics ────────────────────────────────────────────────
  'real analysis':         { level: 'C5', verbs: ['prove', 'evaluate', 'formulate'] },
  'complex analysis':      { level: 'C5', verbs: ['prove', 'evaluate', 'calculate'] },
  'number theory':         { level: 'C5', verbs: ['prove', 'formulate', 'evaluate'] },
  'differential geometry': { level: 'C4', verbs: ['analyze', 'calculate', 'derive'] },
  'numerical methods':     { level: 'C3', verbs: ['compute', 'solve', 'apply'] },

  // ── Specialized Education ───────────────────────────────────────────────
  'special education':     { level: 'C4', verbs: ['analyze', 'adapt', 'implement'] },
  'early childhood':       { level: 'C3', verbs: ['implement', 'facilitate', 'manage'] },
  'instructional design':  { level: 'C6', verbs: ['design', 'develop', 'create'] },
  'tesol':                 { level: 'C4', verbs: ['analyze', 'instruct', 'evaluate'] },
  'bilingual education':   { level: 'C4', verbs: ['analyze', 'implement', 'assess'] },

  // ── Applied Arts & Architecture ─────────────────────────────────────────
  'music theory':          { level: 'C4', verbs: ['analyze', 'interpret', 'differentiate'] },
  'music composition':     { level: 'C6', verbs: ['compose', 'create', 'arrange'] },
  'industrial design':     { level: 'C6', verbs: ['design', 'prototype', 'develop'] },
  'fashion design':        { level: 'C6', verbs: ['design', 'create', 'construct'] },
  'typography':            { level: 'C6', verbs: ['design', 'format', 'apply'] },
  'cinematography':        { level: 'C6', verbs: ['direct', 'produce', 'compose'] },
  'landscape architecture':{ level: 'C6', verbs: ['design', 'plan', 'develop'] },
  'interior design':       { level: 'C6', verbs: ['design', 'plan', 'construct'] },

  // ── Vocational & Applied Management ─────────────────────────────────────
  'hospitality management':{ level: 'C3', verbs: ['manage', 'coordinate', 'implement'] },
  'tourism':               { level: 'C4', verbs: ['analyze', 'plan', 'evaluate'] },
  'culinary arts':         { level: 'C6', verbs: ['prepare', 'create', 'design'] },
  'event management':      { level: 'C6', verbs: ['plan', 'organize', 'coordinate'] },
  'aviation':              { level: 'C3', verbs: ['operate', 'navigate', 'apply'] },
  'logistics':             { level: 'C4', verbs: ['analyze', 'coordinate', 'optimize'] },

  // ── CSE, SWE & CIS ─────────────────────────────────────────────────────
  'software architecture': { level: 'C6', verbs: ['design', 'formulate', 'architect'] },
  'agile methodology':     { level: 'C3', verbs: ['apply', 'implement', 'manage'] },
  'quality assurance':     { level: 'C5', verbs: ['evaluate', 'verify', 'validate'] },
  'system analysis':       { level: 'C4', verbs: ['analyze', 'evaluate', 'model'] },
  'management information':{ level: 'C4', verbs: ['analyze', 'evaluate', 'integrate'] },
  'enterprise resource':   { level: 'C4', verbs: ['analyze', 'implement', 'integrate'] },
  'e-commerce':            { level: 'C6', verbs: ['design', 'develop', 'implement'] },
  'web engineering':       { level: 'C6', verbs: ['design', 'develop', 'deploy'] },
  'mobile application':    { level: 'C6', verbs: ['develop', 'design', 'implement'] },
  'data warehousing':      { level: 'C4', verbs: ['analyze', 'design', 'implement'] },

  // ── EEE & ETE ───────────────────────────────────────────────────────────
  'power system':          { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'electrical machine':    { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'control system':        { level: 'C4', verbs: ['analyze', 'design', 'evaluate'] },
  'vlsi':                  { level: 'C6', verbs: ['design', 'implement', 'layout'] },
  'signal processing':     { level: 'C4', verbs: ['analyze', 'compute', 'filter'] },
  'telecommunication':     { level: 'C4', verbs: ['analyze', 'evaluate', 'modulate'] },
  'cellular network':      { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'microwave engineering': { level: 'C4', verbs: ['analyze', 'calculate', 'design'] },
  'switchgear':            { level: 'C4', verbs: ['analyze', 'evaluate', 'protect'] },
  'power electronics':     { level: 'C4', verbs: ['analyze', 'design', 'convert'] },

  // ── BBA & Commerce ──────────────────────────────────────────────────────
  'financial accounting':  { level: 'C3', verbs: ['prepare', 'calculate', 'apply'] },
  'managerial accounting': { level: 'C4', verbs: ['analyze', 'evaluate', 'calculate'] },
  'strategic management':  { level: 'C6', verbs: ['formulate', 'design', 'evaluate'] },
  'organizational behavior':{ level: 'C4', verbs: ['analyze', 'evaluate', 'examine'] },
  'human resource':        { level: 'C3', verbs: ['apply', 'manage', 'implement'] },
  'marketing management':  { level: 'C4', verbs: ['analyze', 'evaluate', 'formulate'] },
  'business ethics':       { level: 'C5', verbs: ['evaluate', 'judge', 'defend'] },
  'bank management':       { level: 'C4', verbs: ['analyze', 'evaluate', 'manage'] },

  // ── Textile Engineering ─────────────────────────────────────────────────
  'yarn manufacturing':    { level: 'C3', verbs: ['apply', 'process', 'manage'] },
  'fabric manufacturing':  { level: 'C3', verbs: ['apply', 'process', 'manage'] },
  'wet processing':        { level: 'C4', verbs: ['analyze', 'formulate', 'apply'] },
  'apparel manufacturing': { level: 'C3', verbs: ['apply', 'manage', 'implement'] },
  'textile testing':       { level: 'C5', verbs: ['evaluate', 'test', 'analyze'] },
  'quality control':       { level: 'C5', verbs: ['evaluate', 'inspect', 'control'] },

  // ── Pharmacy & Allied Health ────────────────────────────────────────────
  'pharmaceutics':         { level: 'C6', verbs: ['formulate', 'design', 'prepare'] },
  'medicinal chemistry':   { level: 'C4', verbs: ['analyze', 'synthesize', 'differentiate'] },
  'biopharmaceutics':      { level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },
  'clinical pharmacy':     { level: 'C5', verbs: ['evaluate', 'assess', 'monitor'] },

  // ── Civil Engineering ───────────────────────────────────────────────────
  'reinforced concrete':   { level: 'C6', verbs: ['design', 'calculate', 'analyze'] },
  'transportation engineering':{ level: 'C6', verbs: ['design', 'plan', 'evaluate'] },
  'environmental engineering':{ level: 'C4', verbs: ['analyze', 'evaluate', 'design'] },
  'geotechnical engineering':{ level: 'C4', verbs: ['analyze', 'calculate', 'evaluate'] },

  // ── Economics & Development Studies ──────────────────────────────────────
  'development economics': { level: 'C4', verbs: ['analyze', 'evaluate', 'compare'] },
  'bangladesh economy':    { level: 'C4', verbs: ['analyze', 'examine', 'evaluate'] },
  'econometrics':          { level: 'C4', verbs: ['analyze', 'calculate', 'model'] },

  // ── Generic academic patterns ─────────────────────────────────────────────
  'introduction to':       { level: 'C1', verbs: ['define', 'list', 'state', 'identify'] },
  'definition of':         { level: 'C1', verbs: ['define', 'list', 'state'] },
  'basic concept':         { level: 'C1', verbs: ['define', 'list', 'state', 'recall'] },
  'overview':              { level: 'C1', verbs: ['list', 'state', 'identify'] },
  'hands on project':      { level: 'C3', verbs: ['apply', 'implement', 'demonstrate'] },
  'project presentation':  { level: 'C3', verbs: ['apply', 'demonstrate', 'present'] },
  'lab':                   { level: 'C3', verbs: ['apply', 'implement', 'demonstrate'] },
  'case study':            { level: 'C4', verbs: ['analyze', 'evaluate', 'differentiate'] },
  'review':                { level: 'C2', verbs: ['summarize', 'review', 'describe'] },
};

// ── Pre-compiled word-boundary patterns for O(1) safe matching ────────────────
// Prevents substring false positives (e.g. "ram" matching inside "program").
// S5: a key must match whole words. With \b at the start only, "lan" matched "language", "nat"
// "natural", "pos" "position" and "sop" "sophisticated". A key may take a plural or verb ending
// ("routers", "subnetting", "strategies"); keys of up to four letters are acronyms and take only
// a plural "s". Generic structural keys ("introduction to", "overview", "lab", ...) are tried after
// every subject key: "Introduction to design patterns" is a design-patterns week, not a C1 week.
const _GENERIC_TOPIC_KEYS = new Set([
  'introduction to', 'definition of', 'basic concept', 'overview', 'review',
  'case study', 'project presentation', 'hands on project', 'lab',
]);
function _escapeRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function _keyRegex(key) {
  let body = _escapeRegex(key);
  if (key.length > 4 && /[^aeiou]y$/.test(key)) body = body.slice(0, -1) + '(?:y|ies)';
  const tail = key.length <= 4 ? 's?' : '(?:s|es|ing|ting|ning|ed|ted)?';
  return new RegExp(`(?:^|[^a-z0-9])${body}${tail}(?=$|[^a-z0-9])`, 'i');
}
const _MATRIX_PATTERNS = Object.keys(DOMAIN_TOPIC_MATRIX)
  .sort((a, b) => (_GENERIC_TOPIC_KEYS.has(a) - _GENERIC_TOPIC_KEYS.has(b)) || (b.length - a.length))
  .map(key => ({
    key,
    regex: _keyRegex(key),
    entry: DOMAIN_TOPIC_MATRIX[key],
  }));

// ── CO extraction ─────────────────────────────────────────────────────────────

// S8: preambles hide the verb: "To understand…", "Students should be able to understand…",
// "Learners will be able to design…", "Upon completion of this course, students will be able to…".
// The old verb check read "To"/"Students"/"Learners" as the verb ("Learners" became "learn").
function _stripPreamble(text) {
  let t = String(text ?? '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 4; i++) {
    const before = t;
    t = t
      .replace(/^(?:at|by)\s+the\s+end\s+of\b[^,:]{0,80}[,:]\s*/i, '')
      .replace(/^(?:upon|on|after)\s+(?:the\s+)?(?:successful(?:ly)?\s+)?(?:completion|completing|finishing)\b[^,:]{0,80}[,:]\s*/i, '')
      .replace(/^(?:the\s+)?(?:students?|learners?|graduates?|participants?|candidates?)\s+(?:will|should|shall|must|can|would|are\s+expected\s+to)\s+(?:be\s+able\s+to\s+)?/i, '')
      .replace(/^(?:(?:will|should)\s+)?(?:be\s+)?able\s+to\s+/i, '')
      .replace(/^to\s+(?=[a-z])/i, '');
    if (t === before) break;
  }
  return t;
}

function _cleanCoText(raw) {
  // a PDF/DOCX table row can trail its PO mapping or level code onto the CO text ("… PO2, PO3", "… C3")
  const t = _stripPreamble(raw).replace(/(?:\s+(?:p\.?l?\.?o\s*-?\s*\d+|c[1-6])[,;/]?)+\s*$/i, '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

// BUG-SY1 / S2: ONE validity rule on every extraction path (regex, model, DOCX table); the model and
// DOCX paths kept a 15-character floor that dropped "Use recursion." and "Analyze graphs.". A CO
// needs a verb and an object: two words and 12 characters. The patterns reject table cells.
function _isValidCoText(t) {
  const s = String(t ?? '').trim();
  if (s.length < 12 || !/\s/.test(s)) return false;
  // Reject lines that are clearly not CO statements
  if (/^(quiz|midterm|final|assignment|q\/a|presentation|brainstorm|demonstration|lecture|discussion|group\s+work|problem.solving|tutorial|seminar|workshop|po\s*\d|c\.?l?\.?o\.?\s*\d\s*$)/i.test(s)) return false;
  if (/^[\d\s.,;:/-]+$/.test(s)) return false;                       // weights, PO numbers
  if (/^(?:p\.?l?\.?o\.?\s*\d+[\s,;/]*)+$/i.test(s)) return false;   // "PO1, PO3"
  if (/^correlation\s*[:\-]/i.test(s)) return false;
  return true;
}

// S7: codes arrive as "CO1", "CLO 1", "C.O.1", "Course Outcome 2", a bare number from a model (1)
// or nothing. Always return a string (a numeric code crashed the analysis) and keep the document's
// own label: a course that writes CLO1 sees CLO1. The verdict no longer depends on the label.
const _CO_LABEL_SRC = '(C\\.?\\s?L\\.?\\s?O|C\\.?\\s?O|Course\\s+Learning\\s+Outcome|Learning\\s+Outcome|Course\\s+Outcome|Outcome)\\.?\\s*[-#]?\\s*(\\d{1,2})';
const _CO_LINE_RE = new RegExp(`^\\s*(?:[-–•*▪●◦]\\s*)?\\(?\\s*${_CO_LABEL_SRC}(?!\\d)\\s*\\)?\\s*(?:[:.)\\]\\-–—|]+|\\t+)?\\s*(.*)$`, 'i');
const _CO_CELL_RE = new RegExp(`^\\s*${_CO_LABEL_SRC}\\s*$`, 'i');
function _normCode(code, index = 0) {
  const s = String(code ?? '').trim();
  const m = s.match(/^(?:(C\.?\s?L\.?\s?O|C\.?\s?O|Course\s+Learning\s+Outcome|Learning\s+Outcome|Course\s+Outcome|Outcome)\.?\s*[-#]?\s*)?(\d{1,3})$/i);
  if (m) return `${m[1] && /l/i.test(m[1].replace(/outcome/i, '')) ? 'CLO' : 'CO'}${Number(m[2])}`;
  return s || `CO${index + 1}`;
}

// S3: the outcomes section has several usual headings: "Course Outcomes:", "Course Outcomes (COs)",
// "Course Learning Outcomes (CLOs)", "Learning Outcomes", "## Course Outcomes". The old check needed
// "Course Outcomes" followed by ":" or ".", so a CLO profile read as "no outcomes" and the generator
// invented some.
const _CO_HEADER_RE = /^\s*(?:#{1,6}\s*|\*\*\s*)?(?:part\s+[a-z]\s*[:.\-–]\s*|\d+(?:\.\d+)*\.?\s+)?(?:course\s+(?:learning\s+)?outcomes?|learning\s+outcomes?|CLOs|COs)\b(?![-\s]*(?:po\b|program))/i;
const _CO_SECTION_END_RE = /^\s*(?:#{1,6}\s*|\*\*\s*)?(?:\d+(?:\.\d+)*\.?\s+)?(?:part\s+[b-z]\b|mapping\b|co\s*[-–/]\s*po\b|program(?:me)?\s+(?:learning\s+)?outcomes?|course\s+content|content\s+of|contents?\b|teaching\b|weekly\b|week\s*\d|lesson\s+plan|course\s+(?:schedule|plan|rationale|description)|schedule\b|assessment\b|grading\b|text\s*books?|references?\b|reference\s+books|prerequisites?\b)/i;
const _CO_ITEM_RE = /^\s*(?:\(?(\d{1,2})\s*[.):]|[-–•*▪●◦])\s+(\S.*)$/;

/**
 * Outcomes from the lines of an outcomes section (or of a manual paste).
 * Reads "CO1: text", "CO1 - text", "CO1<tab>text", "(CO1) text", "CO1" alone with the text on the
 * next lines (DIU tables read as text), "| CO1 | text | PO1 |" (MarkItDown), and — only when no line
 * carries a CO label — a numbered or bulleted list (code = its number). `plain`: a manual paste with
 * neither labels nor numbers is one outcome per line. A wrapped line continues the outcome above it.
 */
function _parseOutcomeLines(rawLines, { plain = false } = {}) {
  // "CO1: Explain X. CO2: Design Y." on one line → two lines (a clear separator after the label only)
  const lines = rawLines.flatMap(l => String(l ?? '').split(/(?<![A-Za-z0-9])(?=(?:C\.?\s?L\.?\s?O|C\.?\s?O)\s*-?\s*\d{1,2}\s*(?:[:)]|\s[-–—]\s))/i));
  const isRow = (l) => l.trim().startsWith('|');
  const hasLabels = lines.some(l => (isRow(l) ? l.split('|').some(c => _CO_CELL_RE.test(c)) : _CO_LINE_RE.test(l)));
  const hasItems = !hasLabels && lines.some(l => _CO_ITEM_RE.test(l));
  const out = [];
  let cur = null, open = false, k = 0;
  const start = (code, text) => { cur = { code, text: text.trim() }; out.push(cur); open = true; };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { if (cur && cur.text) open = false; continue; }
    if (isRow(line)) {
      open = false;
      const cells = line.split('|').slice(1, -1).map(c => c.trim());
      const at = cells.findIndex(c => _CO_CELL_RE.test(c));
      if (at < 0) continue;
      const m = cells[at].match(_CO_CELL_RE);
      const text = cells.filter((c, i) => i !== at && !/^(?:p\.?l?\.?o\s*-?\s*\d+[\s,;/]*)+$|^c[1-6]$/i.test(c))
        .sort((a, b) => b.length - a.length)[0] || '';
      out.push({ code: _normCode(`${m[1]}${m[2]}`), text });
      continue;
    }
    let m;
    if (hasLabels && (m = line.match(_CO_LINE_RE))) {
      const rest = m[3] || '';
      if (/^[,;/&]/.test(rest) || /^(?:and\s+)?c\.?\s?l?\.?\s?o\s*-?\s*\d/i.test(rest)) { open = false; continue; }   // "CO1, CO2" mapping cell
      start(_normCode(`${m[1]}${m[2]}`), rest);
      continue;
    }
    if (hasItems && (m = line.match(_CO_ITEM_RE))) {
      k = m[1] ? Number(m[1]) : k + 1;
      start(`CO${k}`, m[2]);
      continue;
    }
    // a heading, or a lead-in sentence ("… students will be able to:")
    if (_CO_HEADER_RE.test(line) || /:\s*$/.test(line)) { open = false; continue; }
    if (cur && open && !/^(?:p\.?l?\.?o\s*-?\s*\d|c[1-6]\b|\d+(?:\.\d+)?$)/i.test(line)) {
      cur.text = cur.text ? `${cur.text} ${line}` : line;
      continue;
    }
    open = false;
    if (plain && !hasLabels && !hasItems) { k++; out.push({ code: `CO${k}`, text: line }); }
  }
  const seen = new Set();
  return out.map(o => ({ code: o.code, text: _cleanCoText(o.text) }))
    .filter(o => _isValidCoText(o.text) && !seen.has(o.code) && seen.add(o.code));
}

/**
 * Extract Course Outcomes from raw document text.
 *
 * Handles real DIU course profile formats — confirmed against the document
 * extracted via mammoth where:
 *   - "CO1" appears alone on a line, followed by the CO text on the next line
 *   - "CO1: text" inline format
 *   - "Course Outcome 1: text" format
 *   - Numbered list under a "Course Outcome" section header
 * plus "CLO1", "CO1 - text", "CO1<tab>text" and MarkItDown pipe tables (S9).
 *
 * Strips preamble phrases. Rejects table cells (PO mappings, weights).
 * opts.wholeText: the text is only outcomes (a manual paste), so no section heading is needed and
 * one outcome per line is accepted.
 */
function extractCourseOutcomes(text, opts = {}) {
  text = typeof text === 'string' ? text : String(text ?? '');   // HARDEN-1: null/undefined → no COs, not a crash
  const lines = text.split(/\r?\n/);

  if (opts.wholeText) {
    const cos = _parseOutcomeLines(lines, { plain: true });
    if (cos.length > 0) return cos;
  } else {
    // Section under an outcomes heading, up to the next major heading. A heading is short and has no
    // final full stop, so a CO text line that happens to start with "Content…" does not end the section.
    const isHeading = (l) => _CO_SECTION_END_RE.test(l) && l.trim().length <= 90 && !/\.\s*$/.test(l);
    for (let i = 0; i < lines.length; i++) {
      if (!_CO_HEADER_RE.test(lines[i])) continue;
      let end = Math.min(lines.length, i + 120);
      for (let j = i + 1; j < end; j++) if (isHeading(lines[j])) { end = j; break; }
      const cos = _parseOutcomeLines(lines.slice(i + 1, end));
      if (cos.length > 0) return cos;
    }
  }

  const cos = [];
  const seen = new Set();
  const add = (label, n, t) => {
    const code = _normCode(`${label}${n}`);
    const cleaned = _cleanCoText(t);
    if (_isValidCoText(cleaned) && !seen.has(code)) { seen.add(code); cos.push({ code, text: cleaned }); }
  };

  // ── Pattern B: Inline "CO1: text" format (S9: also "CO1 - text", "CO1) text", "CO1<tab>text") ──
  const co1 = /\b(C\.?L?\.?O\.?)\s*[-.]?\s*(\d+)\s*(?:[:.)\-–—]|\t)\s*(.+?)(?=\b(?:C\.?L?\.?O\.?)\s*[-.]?\s*\d+\s*(?:[:.)\-–—]|\t)|\n\s*\n|$)/gis;
  let m;
  while ((m = co1.exec(text)) !== null) add(m[1], m[2], m[3]);
  if (cos.length > 0) return cos;

  // ── Pattern C: "Course Outcome N: text" ──────────────────────────────────
  const co2 = /((?:Course\s+)?(?:Learning\s+)?Outcome)\s+(\d+)\s*[:.]\s*(.+?)(?=(?:Course\s+)?(?:Learning\s+)?Outcome\s+\d+\s*[:.:]|\n\n|$)/gis;
  while ((m = co2.exec(text)) !== null) add(m[1], m[2], m[3]);

  return cos;
}

/**
 * Extract weekly topics from the course content table.
 *
 * Real DIU format (confirmed via mammoth output):
 *   - Topic content with bullet points
 *   - "Week N" label appears AFTER the content
 *   - Then "Teaching Method" cell
 *   - Then "CO" cell
 *   - Then "Assessment" cell
 *
 * Strategy: find each "Week N" line and walk BACKWARDS to collect the
 * preceding content lines until we hit the previous "Week N-1" or the
 * "PART B" / "Course Content" section header.
 */
function extractWeeklyTopics(text) {
  const lines = text.split('\n').map(l => l.trim());
  
  // 1. The Omni-Catcher Regex
  // Matches: "Week 1", "Wk 1", "W-1", "Chapter 5", "Lec 12", "Module IV", "Unit A", or just "1"
  const OMNI_UNIT_RE = /^(?:Week|Wk|W|Chapter|Ch|Module|Mod|Unit|Lesson|Lec|Class|Sl\.?\s*No\.?)?\s*[\-\.:]?\s*([0-9]{1,2}|[IVX]{1,4}|[A-Z])\s*$/i;
  
  // 2. The Filtration Net
  const SKIP_LINE_RE = /^(brainstorm|demonstration|lecture|discussion|group\s+work|problem.solving|tutorial|seminar|workshop|lab|practical|co\s*\d|co\s*\d\s*,\s*co\s*\d|techniques?|teaching|alignment|time\s+frame|course\s+content|part\s+[a-z]|\d+\s*$|correlation)/i;

  const syllabusMap = new Map();
  const weekIndexes = [];

  // Pass A: Find all timeline anchors
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(OMNI_UNIT_RE);
    if (m) {
      const val = m[1];
      const isNum = /^\d+$/.test(val);
      if (isNum && (parseInt(val, 10) < 1 || parseInt(val, 10) > 40)) continue;
      
      let labelType = lines[i].match(/^[a-z]+/i);
      labelType = labelType ? labelType[0] : 'Unit';
      
      // Normalize to a consistent key (e.g. "Week 1")
      const unitKey = `${labelType.charAt(0).toUpperCase() + labelType.slice(1).toLowerCase()} ${val}`;
      weekIndexes.push({ index: i, unitKey });
    }
  }

  // Fallback if no clean timeline column was found (e.g., inline format)
  if (weekIndexes.length === 0) {
    const fallbackWeeks = [];
    const weekRe = /\b(Week|Chapter|Module|Unit|Lesson)\s+(\d{1,2})\s*[:\-]\s*(.+?)(?=\b(?:Week|Chapter|Module|Unit|Lesson)\s+\d{1,2}\s*[:\-]|\n\n|$)/gis;
    let m;
    while ((m = weekRe.exec(text)) !== null) {
      const topics = m[3].replace(/\s+/g, ' ').trim();
      if (topics.length > 5) fallbackWeeks.push({ week: `${m[1]} ${m[2]}`, topics });
    }
    return fallbackWeeks;
  }

  // Pass B: Map & Merge
  for (let w = 0; w < weekIndexes.length; w++) {
    const { index, unitKey } = weekIndexes[w];
    const prevWeekIdx = w > 0 ? weekIndexes[w - 1].index : -1;

    // Collect content lines leading up to this timeline anchor
    const contentLines = [];
    for (let i = Math.max(prevWeekIdx + 1, index - 30); i < index; i++) {
      const ln = lines[i];
      if (!ln || SKIP_LINE_RE.test(ln)) continue;
      
      let cleanedLn = ln;
      if (/^[∩\u2022\u00b7]/.test(cleanedLn)) {
        cleanedLn = cleanedLn.replace(/^[∩\u2022\u00b7][^a-z0-9]*/i, '').trim();
      }
      contentLines.push(cleanedLn);
    }

    let topics = contentLines.join(' ').replace(/\s+/g, ' ').trim();
    topics = topics.replace(/^(?:Sl\.?\s*)?No\.?\s*/i, '').trim();
    topics = topics.replace(/^\d{1,2}\s+/, '').trim();
    topics = topics.replace(/\bQuiz\s*#?\s*\d+.*$/i, '').trim();
    topics = topics.replace(/[\u2018\u2019\u201A\u201B]/g, "'").replace(/[\u201C\u201D\u201E\u201F]/g, '"');

    if (topics.length > 5) {
      // The Engine Core: LIVE MERGING 
      if (syllabusMap.has(unitKey)) {
        syllabusMap.set(unitKey, `${syllabusMap.get(unitKey)} \n ${topics}`);
      } else {
        syllabusMap.set(unitKey, topics);
      }
    }
  }

  // Convert map back to expected array structure
  const finalWeeks = [];
  for (const [unit, content] of syllabusMap.entries()) {
    // Assessment Noise Filtration: Block AI from hallucinating over exams
    if (/class test|midterm|final exam|presentation|assignment/i.test(content) && content.length < 50) {
      // Pass as noise or mapped appropriately (currently passes as a regular week without triggering LLM)
      finalWeeks.push({ week: unit, topics: content });
    } else {
      finalWeeks.push({ week: unit, topics: content });
    }
  }

  return finalWeeks;
}

// ── Reverse mapper ────────────────────────────────────────────────────────────

/**
 * Given a topic string, find the best matching domain entry.
 * Returns { level, verbs, matchedKeyword } or null.
 *
 * @param {string} topicText
 * @returns {{ level: string, verbs: string[], matchedKeyword: string } | null}
 */
function reverseMapTopic(topicText) {
  // Normalize curly apostrophes/quotes to straight so dictionary keys match
  const t = (topicText || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"');

  // Assessment Detection: Only block PURE assessment weeks (short text that is entirely exam/test)
  // Don't block weeks that have real lesson content mixed with an exam mention
  const isOnlyAssessment = /^\s*(class test|midterm examination|final exam|lab assessment test|review class\s*mid\s*term|revision)/i.test(t)
    || (/\b(midterm|final)\s+(exam|test)/i.test(t) && t.length < 60);
  if (isOnlyAssessment) {
    return null;
  }

  // Use pre-compiled word-boundary patterns to prevent substring false positives
  for (const { key, regex, entry } of _MATRIX_PATTERNS) {
    if (regex.test(t)) {
      return { ...entry, matchedKeyword: key };
    }
  }
  return null;
}

// ── CO verb extractor ─────────────────────────────────────────────────────────

// S8: an outcome built on an unobservable verb. Matched on whole words after the preamble is
// stripped: the old prefix test flagged "Learners will…" as "learn" and missed "To understand…".
const _VAGUE_RE = /^(?:(?:understand|know|comprehend|appreciate|realize|realise|learn|explore|believe|grasp)\b|be(?:come)?\s+(?:aware|familiar|acquainted|exposed|introduced|conversant|knowledgeable|comfortable)\b|get\s+(?:familiar|acquainted|exposure|exposed|introduced)\b|gain\s+(?:(?:an?|the|some|basic|broad|deep|in-depth|hands-on|practical|foundational|sound|working|solid)\s+)*(?:experience|understanding|knowledge|familiarity|insights?|exposure|awareness|appreciation|idea|overview|competence|proficiency)\b|have\s+(?:an?\s+)?(?:\w+\s+)?(?:understanding|knowledge|awareness|appreciation|idea|insight)\b|develop\s+(?:an?\s+|the\s+)?(?:\w+\s+)?(?:understanding|familiarity|awareness|appreciation|proficiency|interest|insight|sense)\b|(?:demonstrate|show|display|exhibit)\s+(?:an?\s+|the\s+)?(?:\w+\s+)?(?:understanding|knowledge|awareness|appreciation|familiarity)\b)/i;
function _vaguePhrase(text) {
  const m = _stripPreamble(text).match(_VAGUE_RE);
  return m ? m[0].toLowerCase() : null;
}

/**
 * Extract the primary action verb from a CO statement.
 * Returns { verb, level, allLevels } or null.
 * S6: the old reader took the LOWEST level of a verb that sits in several levels, so "Develop a
 * mobile application" was C3 and flagged against C6 weeks. The level now comes from the Bloom
 * engine's own reading of the statement (clo-mapper-fast classifyQuestion, which resolves a verb in
 * context), and an outcome that develops or produces something creates it (C6).
 * S8: preambles are stripped first, and a vague verb has no level.
 */
function extractCoVerb(coText) {
  const body = _stripPreamble(coText);
  if (!body || _VAGUE_RE.test(body)) return null;
  const lead = toBaseForm((body.split(/\s+/)[0] || '').replace(/[^a-z-]/gi, ''));
  const r = classifyQuestion({ text: body }) || {};
  let level = r.bloom_level || null;
  let verb = VERB_INDEX[lead] ? lead : ((r.detected_verbs || [])[0] || null);
  if (lead === 'develop' || lead === 'produce') level = 'C6';
  else if (lead === 'write') {
    // classifyQuestion's "write" cue misses plurals ("Write programs" read as C1)
    level = /\b(?:essays?|reports?|proposals?|stories|story|articles?|papers?)\b/i.test(body) ? 'C6'
      : (level && level > 'C3' ? level : 'C3');
  }
  if (!level || !verb) return null;
  return { verb, level, allLevels: VERB_INDEX[verb] || [level] };
}

// ── Coverage: does any week teach the outcome? (BUG-SY2) ──────────────────────
// The old detector compared each CO with a window of weeks picked by its number (CO1 → the first
// weeks) and skipped it when no week there had a matrix level, so a CO that no week covers was
// reported aligned. Now every CO is compared with EVERY week: the CO's subject words (its text
// minus the verb, function words and outcome boilerplate) are looked for in the week topics as
// whole words or stems ("recursive"/"Recursion", "simplify"/"simplification", "analyse"/"analyze").
// Generic academic nouns ("systems", "applications", "analysis") count for less. The share of the
// subject found in the plan is the coverage score; below COVERAGE.threshold the CO is NOT_COVERED.
// Thresholds were set on the dev split of eval/data/syllabus-profiles.json (eval/components/syllabus-gaps.js).
// Dev (25 Dec): not-covered outcomes scored at most 0.44 (two affective ones aside), covered ones from
// 0.47, eight of them at exactly 0.50; so the threshold sits in the gap. A qualifier clause ("using
// nodal analysis") can stand in for an object phrase the plan does not name only when the plan names
// that clause almost in full (clauseThreshold).
const COVERAGE = { threshold: 0.45, clauseThreshold: 0.75, weakWeight: 0.3 };

const _STOP = new Set(`a an the and or nor but of to in on at by for from with without within into onto upon over under
  between among through throughout across about around against along via per as than then so such both either neither each
  every all any some other others another more most less least many much few several various own same also only just very
  well too not no this that these those it its itself they them their we our us you your he she his her who whom whose which
  what when where why how whether while during before after since until if unless because although though is are was were be
  been being do does did done doing have has had having can could will would shall should may might must etc eg ie using use
  used uses based including include includes included given related relevant specific appropriate suitable different diverse
  variety simple basic basics fundamental fundamentals core key main major important importance essential common general
  generic typical standard modern new real world practical effective effectively efficient efficiently correct correctly clear
  clearly proper properly small large complex advanced introductory introduction overview concept concepts conceptual principle
  principles idea ideas knowledge skill skills understanding ability abilities able student students learner learners course
  courses lecture lectures week weeks topic topics session sessions end completion successful successfully problem problems
  solution solutions task tasks way ways aspect aspects issue issues area areas field fields context contexts situation
  situations example examples purpose purposes role roles nature kind kinds type types level levels step steps stage stages
  part parts term terms terminology detail details gained learned learnt acquired real-world`.split(/\s+/).filter(Boolean));
const _WEAK = new Set(`analysis analyses application applications approach approaches characteristic characteristics component
  components development element elements engineering engineer engineers evaluation factor factors feature features
  implementation management method methods methodology operation operations performance process processes procedure
  procedures property properties science sciences system systems technique techniques technology technologies theory theories
  tool tools practice practices strategy strategies activity activities text texts document documents material
  materials content contents`.split(/\s+/).filter(Boolean));

function _undouble(t) { return /([b-df-hj-np-tv-z])\1$/.test(t) && !/(ss|zz|ff)$/.test(t) ? t.slice(0, -1) : t; }
// Light normaliser shared by outcome and week words: British spellings, plurals, -ing, -ed.
function _normWord(w) {
  let t = w;
  if (t.length > 6) t = t.replace(/isation(s?)$/, 'ization$1').replace(/is(e|es|ed|ing)$/, 'iz$1');
  t = t.replace(/yse(s|d)?$/, 'yze$1').replace(/ysing$/, 'yzing');
  if (t.length > 5) t = t.replace(/our(s?)$/, 'or$1').replace(/tre(s?)$/, 'ter$1');
  if (t.length > 4 && t.endsWith('ies')) t = t.slice(0, -3) + 'y';
  else if (t.length > 3 && t.endsWith('s') && !/(ss|us|is)$/.test(t)) t = t.slice(0, -1);
  if (t.length >= 6 && t.endsWith('ing')) t = _undouble(t.slice(0, -3));
  else if (t.length >= 5 && t.endsWith('ed')) t = _undouble(t.slice(0, -2));
  return t;
}
function _words(text) {
  return String(text ?? '').toLowerCase()
    .replace(/c\+\+/g, 'cplusplus').replace(/c#/g, 'csharp')
    .replace(/[‘’']s\b/g, '')
    .split(/[^a-z0-9]+/).filter(w => w && (w.length > 1) && !/^\d{1,2}$/.test(w));
}
// Same word or stem: equal, an "-e" apart (writ/write, comput/compute), or a long common prefix
// (recursion/recursive, simplify/simplification, normal/normalization).
function _sameTerm(a, b) {
  if (a === b || a + 'e' === b || b + 'e' === a) return true;
  const n = Math.min(a.length, b.length);
  if (n < 5) return false;
  let p = 0;
  while (p < n && a[p] === b[p]) p++;
  return p >= 5 && p >= 0.75 * n;
}
const _isVerbWord = (w) => !!VERB_INDEX[toBaseForm(w)];

// A qualifier clause ends the outcome's object phrase: "Compare CPU scheduling algorithms | using
// waiting time …", "Design PID controllers | to meet performance specifications", "Develop
// compensation plans | that are fair …". Weeks name the object, rarely the method or the criterion.
// "of", "and", "between" and "such as" stay inside the object ("the role of …", "X such as Y").
const _QUALIFIER = new Set(['using', 'with', 'without', 'to', 'for', 'by', 'through', 'via', 'in', 'into', 'on',
  'under', 'within', 'across', 'based', 'according', 'that', 'which', 'where', 'when', 'while', 'from', 'against',
  'at', 'so', 'whose', 'during', 'upon', 'towards', 'toward']);
const _LEAD_SKIP = new Set(['between', 'how', 'why', 'what', 'whether', 'of', 'in', 'with', 'about', 'on', 'to', 'for']);
// Manner adverbs say how, not what ("Demonstrate systematically …", "Communicate effectively …").
const _ADVERB_RE = /^[a-z]{3,}(?:ally|ively|ously|fully|ately|ently|antly|ctly|arly|ingly|edly)$/i;
const _DETERMINERS = new Set(['the', 'a', 'an', 'their', 'its', 'this', 'these', 'those', 'such', 'all', 'any']);

// The subject of an outcome: its words after the verb phrase ("Identify, formulate and solve …",
// "Analyze and design …") or after the vague phrase ("Gain knowledge of …"). Each term records its
// clause (0 = the object phrase, 1… = each qualifier clause) and whether it was written in capitals,
// for acronym matching.
function _subjectTerms(coText) {
  const body = _stripPreamble(coText);
  const vague = body.match(_VAGUE_RE);
  let words = body.split(/\s+/).filter(Boolean);
  if (vague) words = body.slice(vague[0].length).split(/\s+/).filter(Boolean);
  else {
    let i = 1;   // the first word of an outcome is its verb, in the lexicon or not ("Configure", "Deliver")
    while (i < words.length) {
      const prev = words[i - 1], w = words[i].replace(/[^a-z-]/gi, '');
      if (/,$/.test(prev) && _isVerbWord(w)) { i++; continue; }
      if (/^(?:and|or|&)$/i.test(w) && i + 1 < words.length && _isVerbWord(words[i + 1].replace(/[^a-z-]/gi, ''))) { i += 2; continue; }
      break;
    }
    words = words.slice(i);
  }
  const bare = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
  // An infinitive: "to" + a verb ("to solve") or + a word followed by a determiner ("to obtain the …")
  const isInfinitive = (w, next) => _isVerbWord(w) || _DETERMINERS.has(next);
  while (words.length) {
    const first = bare(words[0]);
    if (_ADVERB_RE.test(first)) { words.shift(); continue; }
    if (first === 'to' && words.length > 1 && isInfinitive(bare(words[1]), bare(words[2]))) { words.splice(0, 2); continue; }
    if (_LEAD_SKIP.has(first)) { words.shift(); continue; }
    break;
  }
  const toks = words.flatMap(raw => _words(raw).map(w => ({ w, raw })));
  const terms = [];
  const seen = new Set();
  let clause = 0, prevTok = '';
  toks.forEach(({ w, raw }, i) => {
    if (prevTok && _QUALIFIER.has(w) && !_QUALIFIER.has(prevTok)) clause++;
    const skip = _STOP.has(w) || _ADVERB_RE.test(w) || (prevTok === 'to' && isInfinitive(w, (toks[i + 1] || {}).w));
    prevTok = w;
    if (skip) return;
    const norm = _normWord(w);
    if (seen.has(norm)) return;
    seen.add(norm);
    terms.push({ word: w, norm, clause, head: clause === 0, caps: /^[A-Z][A-Z0-9]{1,5}$/.test(raw.replace(/[^A-Za-z0-9]/g, '')),
      weight: _WEAK.has(w) || _isVerbWord(w) ? COVERAGE.weakWeight : 1 });
  });
  return terms;
}

function _weekInfo(topics) {
  const raw = String(topics ?? '');
  const toks = _words(raw).filter(w => !_STOP.has(w));
  // acronyms: "IPA" written in capitals, and the initials of every run of 2–5 subject words
  const caps = new Set((raw.match(/\b[A-Z][A-Z0-9]{1,5}\b/g) || []).map(s => s.toLowerCase()));
  const runs = new Set();
  for (let i = 0; i < toks.length; i++) {
    for (let n = 2; n <= 5 && i + n <= toks.length; n++) runs.add(toks.slice(i, i + n).map(w => w[0]).join(''));
  }
  return { terms: toks.map(_normWord), caps, runs };
}

function _coverage(coText, weekInfo) {
  const terms = _subjectTerms(coText);
  if (!weekInfo.length) return { evaluated: false, reason: 'no_weeks', terms };
  if (!terms.length) return { evaluated: false, reason: 'no_subject_words', terms };
  const N = weekInfo.length;
  // which weeks hold each term (same word or stem, or the acronym of a run of terms)
  const hits = terms.map(t => {
    const set = new Set();
    weekInfo.forEach((w, i) => {
      if (w.terms.some(x => _sameTerm(t.norm, x)) || (t.caps && w.runs.has(t.word))) set.add(i);
    });
    return set;
  });
  for (let i = 0; i < terms.length; i++) {        // "International Phonetic Alphabet" ↔ "IPA"
    for (let n = 2; n <= 5 && i + n <= terms.length; n++) {
      const ac = terms.slice(i, i + n).map(t => t.word[0]).join('');
      weekInfo.forEach((w, k) => { if (w.caps.has(ac)) for (let j = i; j < i + n; j++) hits[j].add(k); });
    }
  }
  // The object phrase decides when it names something specific; when it is generic ("small
  // applications"), the whole outcome does ("… using design patterns"). When the plan does not name
  // the object but names a qualifier clause in full ("Analyze resistive circuits | using nodal
  // analysis" against a week on nodal analysis), that clause carries it.
  const part = (pick) => {
    let total = 0, got = 0;
    const matched = [], missing = [], specific = [];
    terms.forEach((t, i) => {
      if (!pick(t)) return;
      total += t.weight;
      if (t.weight === 1) specific.push(t);
      if (hits[i].size) { got += t.weight; matched.push(t.word); } else missing.push(t);
    });
    // the subject words first, generic ones ("applications") after
    missing.sort((a, b) => b.weight - a.weight);
    return { score: total ? got / total : 0, matched, missing: missing.map(t => t.word), specific: specific.length > 0 };
  };
  const head = part(t => t.clause === 0);
  let use = head.specific ? head : part(() => true);
  let covered = use.score >= COVERAGE.threshold;
  if (!covered && head.specific) {
    const clauses = [...new Set(terms.map(t => t.clause))].filter(c => c > 0);
    for (const c of clauses) {
      const q = part(t => t.clause === c);
      if (q.specific && q.score >= COVERAGE.clauseThreshold) { use = q; covered = true; break; }
    }
  }
  const { score, matched, missing } = use;
  // The weeks that teach it, ranked by the rarer terms they hold: a word found in most weeks
  // ("software" in a software engineering plan) says little about which week covers the outcome.
  const perWeek = new Array(N).fill(0);
  terms.forEach((t, i) => {
    const idf = Math.log(1 + N / Math.max(1, hits[i].size));
    for (const k of hits[i]) perWeek[k] += t.weight * idf;
  });
  const best = Math.max(...perWeek);
  const weeks = best > 0 ? perWeek.map((s, i) => (s > 0 && s >= best / 2 ? i : -1)).filter(i => i >= 0) : [];
  // SYL-CERTAIN: every specific word of the outcome that some week names, whichever clause it is in
  // ("circuit" in "… the equations that characterize the performance of an Electric Circuit").
  const named = terms.filter((t, i) => t.weight === 1 && hits[i].size > 0).map(t => t.word);
  return { evaluated: true, covered, score, weeks, matched, missing, named, terms };
}

// S13: name the weeks a gap is about from their labels; "Weeks 1–15" was printed for 14 weeks.
function _weekSpan(weeks) {
  if (!weeks.length) return '';
  const nums = weeks.flatMap(w => (String(w.week).match(/\d+/g) || []).map(Number));
  if (nums.length && weeks.every(w => /\d/.test(w.week))) {
    const lo = Math.min(...nums), hi = Math.max(...nums);
    return lo === hi ? `Week ${lo}` : `Weeks ${lo}–${hi}`;
  }
  return weeks.length === 1 ? String(weeks[0].week) : `${weeks[0].week} to ${weeks[weeks.length - 1].week}`;
}
function _weekList(weeks) {
  const names = weeks.map(w => String(w.week));
  return names.length <= 4 ? names.join(', ') : `${names.slice(0, 4).join(', ')} and ${names.length - 4} more`;
}

// Highest level held by at least two weeks, else the most frequent one (as before).
function _dominantLevel(weeks) {
  const counts = {};
  for (const w of weeks) if (w.mappedLevel) counts[w.mappedLevel] = (counts[w.mappedLevel] || 0) + 1;
  const levels = Object.keys(counts).sort((a, b) => b.localeCompare(a));
  return levels.find(l => counts[l] >= 2)
    || Object.entries(counts).sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] || null;
}

const _LEVEL_VERBS = {
  C1: ['define', 'list', 'state', 'identify'],
  C2: ['describe', 'explain', 'classify', 'summarize'],
  C3: ['apply', 'implement', 'demonstrate', 'use'],
  C4: ['analyze', 'differentiate', 'contrast', 'examine'],
  C5: ['evaluate', 'critique', 'appraise', 'justify'],
  C6: ['design', 'construct', 'formulate', 'create'],
};
const _cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const _round2 = (x) => Math.round(x * 100) / 100;

// ── Gap detector ──────────────────────────────────────────────────────────────

// Per-outcome statuses and gap types. Stable names: the screen and the exports show them.
const OUTCOME_STATUS = { ALIGNED: 'ALIGNED', GAP: 'GAP', CHECK: 'CHECK', NOT_EVALUATED: 'NOT_EVALUATED' };
const GAP_TYPES = { NON_MEASURABLE_VERB: 'NON_MEASURABLE_VERB', NOT_COVERED: 'NOT_COVERED', LEVEL_MISMATCH: 'LEVEL_MISMATCH' };
const LEVEL_GAP = 2;   // flag only when the CO is two or more levels below the weeks (C3 vs C5, not C3 vs C4)

function _weekSummary(weeks) {
  return weeks.map(w => `${w.week}: ${String(w.topics).slice(0, 60)}`).join('; ');
}

function _nonMeasurableGap(co, phrase, refWeeks, span) {
  const lvl = _dominantLevel(refWeeks) || 'C2';
  const verbs = _LEVEL_VERBS[lvl] || _LEVEL_VERBS.C2;
  // keep the teacher's subject: "Gain knowledge of distributed systems" → "Explain distributed systems"
  const rest = _stripPreamble(co.text).slice(phrase.length).replace(/^\s*(?:of|in|with|about|on|to|for)\s+/i, '')
    .replace(/^(?:using|applying|working\s+with)\s+/i, '').trim();
  return {
    co:                  co.code,
    co_text:             co.text,
    co_level:            null,
    co_verb:             phrase,
    week_range:          refWeeks.length ? _weekSpan(refWeeks) : span,
    week_topics:         _weekSummary(refWeeks.slice(0, 4)),
    expected_level:      lvl,
    expected_level_name: BLOOMS_NAMES[lvl] || '',
    gap_type:            GAP_TYPES.NON_MEASURABLE_VERB,
    gap_description:     `CO uses the non-measurable verb "${phrase}". This cannot be assessed or measured. Replace with a specific Bloom's action verb.`,
    suggested_verbs:     verbs,
    suggested_rewrite:   rest.length > 3 ? `${_cap(verbs[0])} ${rest}` : `${_cap(verbs[0])} the core concepts and skills described in this outcome.`,
  };
}

// How sure a NOT_COVERED finding is (SYL-CERTAIN, 2026-12-25). Word overlap cannot tell "the plan teaches
// this under other words" from "the plan does not teach this" once SOME of the outcome is in the plan:
// "Demonstrate systematically to obtain the equations that characterize the performance of an Electric
// Circuit" against a circuits plan that never says "equations" (the reference profile in
// scripts/test-syllabus-mapper.js, where this outcome is known to be fine). So:
//   'none'  nothing of the outcome's subject is in any week: said firmly ("No week covers this outcome").
//   'part'  some of it is: said as a thing to check, never as a fact, and it does not count as a firm gap.
const CERTAINTY = { NONE: 'none', PART: 'part' };

function _notCoveredGap(co, cov, weeks, span) {
  const verb = extractCoVerb(co.text);
  const q = (list) => list.slice(0, 6).map(t => `"${t}"`).join(', ');
  const named = [...new Set([...(cov.named || []), ...cov.matched])];
  const part = named.length > 0;
  const are = (list) => (list.length === 1 ? 'appears' : 'appear');
  const description = part
    ? `Please check this outcome: the weekly plan names ${q(named)}, but ${q(cov.missing)} ${are(cov.missing)} in none of the ${weeks.length} weekly topics (${span}). If a week teaches it under other words, nothing needs to change; if not, add teaching weeks for it or reword the outcome.`
    : `No week covers this outcome: ${q(cov.missing)} ${are(cov.missing)} in none of the ${weeks.length} weekly topics (${span}). Add teaching weeks for it, or replace it with an outcome the plan supports.`;
  return {
    certainty:           part ? CERTAINTY.PART : CERTAINTY.NONE,
    co:                  co.code,
    co_text:             co.text,
    co_level:            verb?.level || null,
    co_verb:             verb?.verb || null,
    week_range:          span,
    week_topics:         '',
    expected_level:      null,
    expected_level_name: '',
    gap_type:            GAP_TYPES.NOT_COVERED,
    gap_description:     description,
    suggested_verbs:     [],
    suggested_rewrite:   '',   // a string, never null: the exports and scripts print it as text
    coverage_score:      _round2(cov.score),
    missing_terms:       cov.missing,
    matched_terms:       cov.matched,
    named_terms:         named,        // every specific word of the outcome that some week names
  };
}

// The CO's verb against the weeks that teach it (not a window picked by the CO's number).
// The CO is under-specified only if even the lowest-level week that teaches it works two or more
// levels higher: one week that teaches the topic at the CO's level makes that level legitimate
// ("Convert between regular expressions, NFA and DFA" next to a week that designs DFAs).
function _levelCheck(co, coverWeeks) {
  const verb = extractCoVerb(co.text);
  const mapped = coverWeeks.filter(w => w.mappedLevel);
  if (!verb || !mapped.length) return { status: 'not_evaluated' };
  const dom = mapped.map(w => w.mappedLevel).sort()[0];
  if (Number(dom[1]) - Number(verb.level[1]) < LEVEL_GAP) return { status: 'ok' };
  // S6: never suggest the verb the CO already uses ("Develop the design and…")
  let verbs = mapped.filter(w => w.mappedLevel === dom).flatMap(w => w.mappedVerbs || [])
    .filter((v, i, a) => a.indexOf(v) === i && v !== verb.verb).slice(0, 4);
  if (!verbs.length) verbs = (_LEVEL_VERBS[dom] || []).filter(v => v !== verb.verb);
  const at = mapped.filter(w => w.mappedLevel === dom);
  const body = _stripPreamble(co.text);
  const rest = body.split(/\s+/).slice(1).join(' ');
  return {
    status: 'too_low',
    gap: {
      co:                  co.code,
      co_text:             co.text,
      co_level:            verb.level,
      co_verb:             verb.verb,
      week_range:          _weekList(at),
      week_topics:         _weekSummary(at),
      expected_level:      dom,
      expected_level_name: BLOOMS_NAMES[dom] || '',
      gap_type:            GAP_TYPES.LEVEL_MISMATCH,
      gap_description:     `CO uses "${verb.verb}" (${verb.level} ${BLOOMS_NAMES[verb.level] || ''}), but the weeks that teach it (${_weekList(at)}) work at ${dom} ${BLOOMS_NAMES[dom] || ''} (${_weekSummary(at).slice(0, 100)}).`,
      suggested_verbs:     verbs,
      suggested_rewrite:   rest.length > 3 ? `${_cap(verbs[0] || 'analyze')} ${rest}`
        : `${_cap(verbs[0] || 'analyze')} ${_buildRewriteHint(co.text, dom, verbs, at)}`,
    },
  };
}

/**
 * Check every CO against the whole weekly plan.
 * Returns { outcomes, gaps }: each outcome carries
 *   status:        ALIGNED | GAP | NOT_EVALUATED (NOT_EVALUATED never counts as aligned)
 *   status_reason: one sentence for the teacher
 *   checks:        { measurable: bool, coverage: 'covered'|'not_covered'|'not_evaluated',
 *                    level: 'ok'|'too_low'|'not_evaluated' }
 *   coverage:      { score, weeks, matched_terms, missing_terms } or null
 * and gaps are NON_MEASURABLE_VERB, NOT_COVERED and LEVEL_MISMATCH, in that order per CO.
 * S4: the hard-coded "irrelevant domain" keyword lists are gone. They flagged correct outcomes
 * ("Simplify Boolean functions" in a logic course; every CO of a discrete mathematics course).
 * Content that the plan does not teach is now caught by the coverage check, in any subject.
 * Outcomes written by the AI (source 'generated', S3) are not checked.
 *
 * @param {{ code, text, source? }[]} cos
 * @param {{ week, topics, mappedLevel, mappedVerbs }[]} mappedWeeks
 */
function assessOutcomes(cos, mappedWeeks) {
  const weeks = (Array.isArray(mappedWeeks) ? mappedWeeks : [])
    .filter(w => w && typeof w.topics === 'string' && w.topics.trim());
  const weekInfo = weeks.map(w => _weekInfo(w.topics));
  const span = _weekSpan(weeks);
  const outcomes = [];
  const gaps = [];

  (Array.isArray(cos) ? cos : []).forEach((raw, idx) => {
    if (!raw) return;
    const co = { ...raw, code: _normCode(raw.code, idx), text: String(raw.text ?? '').trim() };
    const checks = { measurable: null, coverage: 'not_evaluated', level: 'not_evaluated' };
    if (raw.source === 'generated') {
      outcomes.push({ ...co, status: OUTCOME_STATUS.NOT_EVALUATED, checks, coverage: null,
        status_reason: 'Written by the AI from the weekly plan, not read from the course profile; not checked.' });
      return;
    }
    const own = [];
    const phrase = _vaguePhrase(co.text);
    checks.measurable = !phrase;
    const cov = _coverage(co.text, weekInfo);
    const coverWeeks = cov.evaluated ? cov.weeks.map(i => weeks[i]) : [];
    if (phrase) own.push(_nonMeasurableGap(co, phrase, coverWeeks.length ? coverWeeks : weeks, span));
    if (cov.evaluated) {
      checks.coverage = cov.covered ? 'covered' : 'not_covered';
      if (!cov.covered) own.push(_notCoveredGap(co, cov, weeks, span));
      else if (!phrase) {
        const lv = _levelCheck(co, coverWeeks);
        checks.level = lv.status;
        if (lv.gap) own.push(lv.gap);
      }
    }
    let status, reason;
    if (own.length) {
      const WHY = {
        NON_MEASURABLE_VERB: 'its verb cannot be measured',
        NOT_COVERED:         'no week teaches it',
        LEVEL_MISMATCH:      'its verb is two or more Bloom levels below what the weeks teach',
      };
      // SYL-CERTAIN: an outcome whose only finding is "the plan names part of it" is one to CHECK, not a gap.
      const onlyToCheck = own.every(g => g.gap_type === GAP_TYPES.NOT_COVERED && g.certainty === CERTAINTY.PART);
      status = onlyToCheck ? OUTCOME_STATUS.CHECK : OUTCOME_STATUS.GAP;
      reason = _cap(own.map(g => (g.certainty === CERTAINTY.PART ? 'the weekly plan names only part of it; please check' : WHY[g.gap_type])).join('; '))
        + (cov.evaluated ? '.' : '; whether a week teaches it could not be checked.');
    } else if (cov.evaluated) {
      status = OUTCOME_STATUS.ALIGNED;
      reason = `Taught in ${_weekList(coverWeeks)}.`;
    } else {
      status = OUTCOME_STATUS.NOT_EVALUATED;
      reason = cov.reason === 'no_weeks' ? 'There are no weekly topics to compare it with.'
        : 'It names no subject that could be looked for in the weekly plan; rewrite it around what is taught.';
    }
    outcomes.push({
      ...co, status, status_reason: reason, checks,
      coverage: cov.evaluated
        ? { score: _round2(cov.score), weeks: coverWeeks.map(w => w.week), matched_terms: cov.matched, missing_terms: cov.missing }
        : null,
    });
    gaps.push(...own);
  });
  return { outcomes, gaps };
}

/**
 * Compare CO statements against weekly topic mappings.
 * Returns the alignment gaps (see assessOutcomes for the per-CO statuses).
 *
 * @param {{ code, text }[]} cos
 * @param {{ week, topics, mappedLevel, mappedVerbs }[]} mappedWeeks
 * @returns {{ co, gap_type, gap_description, suggested_verbs, suggested_rewrite }[]}
 */
function detectAlignmentGaps(cos, mappedWeeks) {
  return assessOutcomes(cos, mappedWeeks).gaps;
}

/**
 * Build a draft rewrite hint for a CO statement.
 * Filters out generic structural keywords (intro/case study/etc.) from the
 * topic list so the suggestion sounds like a real CO, not a table of contents.
 */
function _hasWord(text, phrase) {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9])' + esc + '($|[^a-z0-9])').test(text);
}

function _buildRewriteHint(coText, targetLevel, verbs, relevantWeeks) {
  // Generic structural keywords that aren't real domain topics
  const STRUCTURAL_FILLERS = new Set([
    'introduction to', 'definition of', 'basic concept', 'overview', 'review',
    'case study', 'project presentation', 'hands on project', 'lab',
  ]);

  const topicKeywords = relevantWeeks
    .flatMap(w => {
      const t = w.topics.toLowerCase();
      // whole words only: "ram" used to match inside "diagram" ("…of phasor and ram and impedance")
      return Object.keys(DOMAIN_TOPIC_MATRIX).filter(k =>
        !STRUCTURAL_FILLERS.has(k) && _hasWord(t, k)
      );
    })
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .slice(0, 4)
    .join(' and ');

  if (topicKeywords) {
    return `the design and operational principles of ${topicKeywords}, including their practical applications.`;
  }
  return `the core technical components detailed in the syllabus, focusing on specific engineering applications.`;
}

/**
 * Mode 2 Generator: Create Course Outcomes from a weekly schedule using the LLM.
 */
async function _generateCOsWithLLM(weeks, routing = {}) {
  try {
    const modelRouter = routing.router || require('../ai/model-router');
    const { generateCourseOutcomesPrompt } = require('../../prompts/templates/syllabus-extractor');
    const genPrompt = generateCourseOutcomesPrompt(weeks);

    const sharedOpts = {
      isJson:       true,
      maxTokens:    3000,
      numCtx:       4096,
      think:        false,
      systemPrompt: genPrompt.system
    };

    let opts = { ...sharedOpts, model: 'ollama' };
    console.log(`[syllabus-mapper] Calling LLM (ollama) for CO Generation`);
    let resp = await modelRouter.send(genPrompt.user, {}, opts).catch(()=>null);
    if (resp && resp.text && resp.text.trim().length > 5) {
       const parsed = _parseExtractionResponse(resp.text, '');
       if (parsed && parsed.cos && parsed.cos.length > 0) return parsed.cos.map(c => ({ ...c, generated_by: 'ollama' }));
    }

    // S12: routing.openrouterApiKey is set only when the teacher chose OpenRouter (see _routing)
    if (routing.openrouterApiKey) {
      opts = { ...sharedOpts, model: 'openrouter', apiKey: routing.openrouterApiKey };
      console.log(`[syllabus-mapper] Calling LLM (openrouter) for CO Generation`);
      resp = await modelRouter.send(genPrompt.user, {}, opts).catch(()=>null);
      if (resp && resp.text) {
        const parsed = _parseExtractionResponse(resp.text, '');
        if (parsed && parsed.cos && parsed.cos.length > 0) return parsed.cos.map(c => ({ ...c, generated_by: 'openrouter' }));
      }
    }
  } catch (e) {
    console.warn('[syllabus-mapper] CO Generation failed:', e.message);
  }
  return [];
}

/**
 * LLM-based extraction — hybrid strategy.
 * Units are pre-extracted deterministically (regex, zero tokens).
 * LLM is only asked to parse the CO section. If deterministic units fail,
 * it runs a Two-Pass pipeline (Pass 1: COs, Pass 2: Weeks).
 */
async function _extractWithLLM(rawText, routing = {}) {
  if (!rawText || rawText.length < 50) return null;

  try {
    const modelRouter = routing.router || require('../ai/model-router');
    const { coExtractorPrompt, weekExtractorPrompt, extractUnitsFromText, generateCourseOutcomesPrompt } = require('../../prompts/templates/syllabus-extractor');

    // Pass 1: Deterministic units
    const preUnits = extractUnitsFromText(rawText);
    console.log(`[syllabus-mapper] Pre-extracted ${preUnits.length} units deterministically`);

    const sharedOpts = {
      isJson:       true,
      maxTokens:    3000,
      numCtx:       4096,   // Two-pass keeps chunks small, so 4096 is completely safe
      think:        false,
    };

    let modelUsed = null;   // S1: report which model actually answered, if any
    async function runPass(promptObj, label) {
      const opts = { ...sharedOpts, systemPrompt: promptObj.system };
      opts.model = 'ollama';
      console.log(`[syllabus-mapper] Calling LLM (ollama) for ${label}`);
      try {
        const resp = await modelRouter.send(promptObj.user, {}, opts);
        if (resp && resp.text && resp.text.trim().length > 5) {
          const parsed = _parseExtractionResponse(resp.text, rawText);
          if (parsed) modelUsed = modelUsed || 'ollama';
          return parsed;
        }
      } catch (ollamaErr) {
        console.warn(`[syllabus-mapper] Ollama failed for ${label}:`, ollamaErr.message);
      }

      // S12: up to 18,000 characters of the profile went to OpenRouter whenever a key was stored,
      // whatever provider the teacher had chosen. routing.openrouterApiKey is now set only when the
      // chosen provider IS OpenRouter (_routing); otherwise there is no cloud fallback at all.
      if (routing.openrouterApiKey) {
        opts.model  = 'openrouter';
        opts.apiKey = routing.openrouterApiKey;
        console.log(`[syllabus-mapper] Calling LLM (openrouter) for ${label}`);
        try {
          const resp = await modelRouter.send(promptObj.user, {}, opts);
          if (resp && resp.text) {
            const parsed = _parseExtractionResponse(resp.text, rawText);
            if (parsed) modelUsed = modelUsed || 'openrouter';
            return parsed;
          }
        } catch (e) {
          console.warn(`[syllabus-mapper] OpenRouter failed for ${label}:`, e.message);
        }
      }
      return null;
    }

    // THE FORK: Decide whether to Audit or Generate
    let cos = [];
    let isGeneratorMode = false;

    // 1. The Regex Safety Net: Grab ONLY the CO section, stopping before the timeline.
    // S3: also "Course Learning Outcomes (CLOs)" and "Learning Outcomes"; that heading used to send
    // the document to generator mode, which invents outcomes.
    const coSectionRegex = /(?:Course\s+(?:Learning\s+)?Outcomes?|Learning\s+Outcomes?|\bCLOs\b)[\s\S]*?(?=Mapping\s+of\s+Course|PART\s+B|Course\s+Content|$)/i;
    const coMatch = rawText.match(coSectionRegex);

    // AI-ROUTE (2026-12-25): the rules read the outcomes first; a model is asked only when they find none.
    // On the 28 dev profiles the rules and Claude read the same outcomes (141 of 142), and the rules answer
    // at once, offline (eval/COMPARISON.md).
    const ruleCos = extractCourseOutcomes(rawText);
    let cosBy = null;
    if (ruleCos.length > 0) {
      cos.push(...ruleCos);
      cosBy = 'text-regex';
    } else if (coMatch && coMatch[0].length > 100) {
      // AUDITOR MODE
      console.log("🚀 Auditor Mode Engaged! Document has existing COs.");
      
      // 2. THE FIX: Pass ONLY the sliced table to the LLM, not the massive rawText!
      const pass1Payload = coMatch[0]; 
      const coPrompt = coExtractorPrompt(pass1Payload);
      
      const pass1Result = await runPass(coPrompt, 'CO extraction');
      if (pass1Result?.cos) {
        cos.push(...pass1Result.cos);
        if (pass1Result.cos.length) cosBy = 'llm';
      }
    } else {
      // GENERATOR MODE
      console.log("🛠️ Generator Mode Engaged! No COs found.");
      isGeneratorMode = true;
    }

    let weeks = preUnits;
    let weeksBy = preUnits.length ? 'text-regex' : null;   // S1: the pre-extracted units are NOT the model's
    if (preUnits.length === 0) {
      const weekPrompt = weekExtractorPrompt(rawText);
      const pass2Result = await runPass(weekPrompt, 'Week extraction');
      weeks = pass2Result?.weeks || [];
      if (weeks.length) weeksBy = 'llm';
    }

    console.log(`[syllabus-mapper] Final: ${cos.length} COs, ${weeks.length} units`);
    if (cos.length === 0 && weeks.length === 0) return null;
    return { cos, weeks, cosBy, weeksBy, modelUsed };

  } catch (e) {
    console.warn('[syllabus-mapper] LLM extraction failed:', e.message);
    return null;
  }
}

/**
 * Parse and validate the raw text response from any extraction LLM call.
 * Shared by both the Ollama and OpenRouter paths.
 * Includes partial-JSON recovery: if the model was cut off mid-output,
 * salvage whatever complete entries exist rather than returning null.
 */
function _parseExtractionResponse(rawResponse, originalText) {
  let cleaned = rawResponse.trim()
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '').replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '').trim();

  const firstBracket = cleaned.match(/[{[]/);
  if (firstBracket) {
    cleaned = cleaned.slice(firstBracket.index);
  }

  // ── Attempt 1: clean parse ────────────────────────────────────────────
  let parsed = null;
  try {
    const lastChar = cleaned[0] === '[' ? ']' : '}';
    const jsonEnd = cleaned.lastIndexOf(lastChar);
    if (jsonEnd > 0) {
      parsed = JSON.parse(cleaned.slice(0, jsonEnd + 1));
    }
  } catch (_) {}

  // ── Attempt 2: partial recovery — truncated JSON ──────────────────────
  if (!parsed) {
    try {
      const lastComplete = cleaned.lastIndexOf('"}');
      if (lastComplete > 0) {
        const salvaged = cleaned.slice(0, lastComplete + 2) + (cleaned[0] === '[' ? ']' : ']}');
        const fixed = salvaged.replace(/,\s*\]/, ']');
        parsed = JSON.parse(fixed);
        console.warn('[syllabus-mapper] Partial JSON recovery succeeded');
      }
    } catch (_) {}
  }

  if (!parsed) {
    console.warn('[syllabus-mapper] LLM JSON parse failed — could not recover');
    console.warn('[syllabus-mapper] Response preview:', cleaned.slice(0, 300));
    return null;
  }

  // If the model output a raw array instead of an object, map it to the expected keys
  if (Array.isArray(parsed)) {
    if (parsed.length > 0 && parsed[0].code) {
      parsed = { course_outcomes: parsed };
    } else if (parsed.length > 0 && parsed[0].week) {
      parsed = { weekly_topics: parsed };
    } else {
      parsed = { course_outcomes: parsed };
    }
  }

  const cos   = Array.isArray(parsed.course_outcomes) ? parsed.course_outcomes : [];
  let weeks = Array.isArray(parsed.weekly_topics)   ? parsed.weekly_topics   : [];
  
  // Normalize keys in case the model used uppercase 'Week' or 'Topic'
  weeks = weeks.map(w => {
    if (!w) return null;
    const weekKey = Object.keys(w).find(k => k.toLowerCase() === 'week') || 'week';
    const topicKey = Object.keys(w).find(k => k.toLowerCase().includes('topic')) || 'topics';
    
    let topicsVal = w[topicKey] || Object.values(w)[0];
    if (Array.isArray(topicsVal)) {
      topicsVal = topicsVal.filter(t => typeof t === 'string').join(', ');
    }
    
    return {
      week: w[weekKey] || Object.keys(w)[0],
      topics: topicsVal
    };
  }).filter(Boolean);

  console.log(`[syllabus-mapper] Parsed: ${cos.length} COs, ${weeks.length} weeks`);

  // S2: the same validity rule as the regex path (the old 15-character floor dropped "Use recursion.")
  // S7: a code is always a string ("CO1"/"CLO1"); a numeric code from the model crashed the analysis
  const validCos = cos
    .map((c, i) => (c && typeof c.text === 'string' ? { code: _normCode(c.code, i), text: _cleanCoText(c.text) } : null))
    .filter(c => c && _isValidCoText(c.text));
  const validWeeks = weeks.filter(w =>
    w && w.week && w.topics && typeof w.topics === 'string' && w.topics.length > 5);

  return { cos: validCos, weeks: validWeeks };
}


/**
 * DOCX Table-aware extraction using mammoth's HTML output.
 * This is the most reliable strategy for DIU course profiles because it
 * preserves table structure — we can read columns directly instead of
 * guessing where each cell starts and ends in flattened text.
 *
 * Returns null if the document isn't a DOCX or table extraction fails —
 * caller should fall back to text-based extraction.
 *
 * @param {Buffer} buffer
 * @returns {Promise<{ cos: object[], weeks: object[] } | null>}
 */
async function _extractFromDocxTables(buffer) {
  try {
    const mammoth = require('mammoth');
    const { value: html } = await mammoth.convertToHtml({ buffer });

    if (!html || !html.includes('<table')) return null;

    // ── Parse tables out of the HTML ──────────────────────────────────
    // Each table cell is <td>...</td>. Extract rows and cells.
    const tables = [];
    const tableRe = /<table[^>]*>([\s\S]*?)<\/table>/gi;
    let m;
    while ((m = tableRe.exec(html)) !== null) {
      const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
      const rows = [];
      let r;
      while ((r = rowRe.exec(m[1])) !== null) {
        const cellRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
        const cells = [];
        let c;
        while ((c = cellRe.exec(r[1])) !== null) {
          // Strip HTML tags, decode entities, normalize whitespace
          const cellText = c[1]
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/\s+/g, ' ')
            .trim();
          cells.push(cellText);
        }
        if (cells.length > 0) rows.push(cells);
      }
      if (rows.length > 0) tables.push(rows);
    }

    if (tables.length === 0) return null;

    // ── Find the CO table ─────────────────────────────────────────────
    // Look for a table where the first column has CO codes (CO1, CO2, etc.)
    const cos = [];
    for (const table of tables) {
      let hits = 0;
      for (const row of table) {
        if (row.length < 2) continue;
        const first = row[0].trim();
        if (_CO_CELL_RE.test(first)) {
          hits++;
        }
      }
      if (hits >= 2) {
        // This is the CO table
        for (const row of table) {
          if (row.length < 2) continue;
          const first = row[0].trim();
          const m = first.match(_CO_CELL_RE);
          if (!m) continue;
          // Find the longest non-empty cell after the CO code — that's the text
          let coText = '';
          for (let i = 1; i < row.length; i++) {
            if (row[i].length > coText.length) coText = row[i];
          }
          coText = _cleanCoText(coText);
          // S2: same rule as the other paths ("Use recursion." was dropped by a 15-character floor);
          // S7: keep the table's own label (CLO1 stays CLO1)
          if (_isValidCoText(coText)) {
            cos.push({ code: _normCode(`${m[1]}${m[2]}`), text: coText });
          }
        }
        break; // only process the first CO table
      }
    }

    // ── Find the Weekly Content table ─────────────────────────────────
    // Look for a table where some column has "Week N" values
    const weeks = [];
    for (const table of tables) {
      // Find which column index contains "Week N" entries
      const colWeekHits = [0, 0, 0, 0, 0, 0, 0]; // first 7 columns
      let weekColIdx = -1;
      // S9: "Weeks 3-4" and "Week 7-8" rows were dropped (only "Week N" exactly was a week)
      const weekCellRe = new RegExp(`${UNIT_LABEL_RE.source}\\s*$`, 'i');
      for (const row of table) {
        for (let i = 0; i < Math.min(row.length, 7); i++) {
          if (weekCellRe.test(row[i].trim())) colWeekHits[i]++;
        }
      }
      const maxHits = Math.max(...colWeekHits);
      if (maxHits >= 3) {
        weekColIdx = colWeekHits.indexOf(maxHits);

        // The content column is typically just before the week column,
        // or the longest text cell in the row.
        for (const row of table) {
          if (row.length < 2) continue;
          const weekCell = row[weekColIdx]?.trim() || '';
          const weekMatch = weekCell.match(weekCellRe);
          if (!weekMatch) continue;

          // Find the content cell — longest cell that is NOT a teaching
          // method, NOT an assessment, NOT just numbers, NOT a CO reference.
          // S9: short topics ("Arrays", "Generics") count; the old 10-character floor dropped them.
          let bestCell = '';
          let longestCell = '';
          for (let i = 0; i < row.length; i++) {
            if (i === weekColIdx) continue;
            const cell = row[i].trim();
            if ((cell.match(/[a-z]/gi) || []).length < 3) continue;
            if (cell.length > longestCell.length) longestCell = cell;
            if (isNoiseCell(cell)) continue;
            if (cell.length > bestCell.length) bestCell = cell;
          }
          if (!bestCell) bestCell = longestCell;   // "Midterm examination" keeps its row

          if (bestCell) {
            weeks.push({ week: unitLabel(weekMatch), topics: bestCell });
          }
        }
        break;
      }
    }

    return { cos, weeks };
  } catch (e) {
    console.warn('[syllabus-mapper] DOCX table extraction failed:', e.message);
    return null;
  }
}



/**
 * Analyze a course profile document and generate syllabus alignment suggestions.
 *
 * @param {Buffer}   buffer    — raw file buffer (DOCX or PDF)
 * @param {string}   mimeType  — MIME type
 * @param {Function} [onProgress]
 * @param {string|object} [routing] — the OpenRouter key (string, as main.js passes it), or
 *   { openrouterApiKey, activeModel, modelRouter }. S12: OpenRouter is used only when the active
 *   (chosen) provider is 'openrouter'; activeModel defaults to the model router's choice.
 * @returns {Promise<{
 *   courseOutcomes: { code, text, status, status_reason, checks, coverage, source? }[],
 *   weeklyTopics:   { week, topics, mappedLevel, mappedVerbs, matchedKeyword }[],
 *   alignmentGaps:  { co, gap_type, gap_description, suggested_verbs, suggested_rewrite }[],
 *   diagnostics:    { strategy, sources, modelUsed, outcomesGenerated, suggestion, … },
 *   summary:        { totalCOs, totalWeeks, gapsFound, overallHealth, outcomesAligned,
 *                     outcomesWithGaps, notEvaluated, outcomesSource, strategy }
 * }>}
 */
async function analyzeSyllabus(buffer, mimeType, onProgress, routing) {
  const step = (s, d = '') => { try { if (onProgress) onProgress(s, d); } catch (_) {} };

  const isDocx = mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              || mimeType === 'docx';
  const isPdf  = mimeType === 'application/pdf' || mimeType === 'pdf';

  // ── Always extract raw text first (needed for LLM extraction) ────────
  // Prefer MarkItDown (preserves Markdown table structure) over legacy extractText.
  step('extract', 'Extracting document text…');
  let rawText = '';
  try {
    const { extractWithMarkItDown, isAvailable } = require('./markitdown-extractor');
    const mdAvailable = isAvailable();
    console.log('[syllabus-mapper] MarkItDown available:', mdAvailable);
    if (mdAvailable) {
      const os = require('os');
      const path = require('path');
      const fs = require('fs');
      const ext = isPdf ? '.pdf' : isDocx ? '.docx' : '';
      const tmpFile = path.join(os.tmpdir(), `fm-syl-${Date.now()}${ext}`);
      fs.writeFileSync(tmpFile, Buffer.from(buffer));
      console.log('[syllabus-mapper] Wrote temp file:', tmpFile, 'size:', fs.statSync(tmpFile).size);
      try {
        step('extract', 'Initializing ML document engine…');
        console.log('[syllabus-mapper] Calling MarkItDown...');
        rawText = await extractWithMarkItDown(tmpFile);
        console.log('[syllabus-mapper] MarkItDown returned', rawText.length, 'chars');
      } finally {
        try { fs.unlinkSync(tmpFile); } catch (_) {}
      }
    } else {
      console.log('[syllabus-mapper] MarkItDown unavailable, using legacy extractor');
      const { extractText } = require('./blooms-engine');
      rawText = await extractText(Buffer.from(buffer), mimeType);
    }
  } catch (e) {
    console.warn('[syllabus-mapper] Primary extraction failed, falling back:', e.message);
    console.warn('[syllabus-mapper] Stack:', e.stack);
    try {
      const { extractText } = require('./blooms-engine');
      rawText = await extractText(Buffer.from(buffer), mimeType);
    } catch (e2) {
      console.warn('[syllabus-mapper] Legacy extraction also failed:', e2.message);
    }
  }
  step('extract_done', `Extracted ${rawText.length} characters`);

  const opts = (routing && typeof routing === 'object') ? routing : { openrouterApiKey: routing || null };
  return analyzeSyllabusText(rawText, { ...opts, onProgress, buffer: Buffer.from(buffer), isDocx });
}

// S12: which model calls are allowed. The local model first, as before. OpenRouter only when the
// teacher's chosen provider IS OpenRouter: main.js passes the stored key whatever the choice, and
// the profile used to go to OpenRouter whenever the local model failed. No other cloud fallback.
function _routing(opts = {}) {
  const router = opts.modelRouter || require('../ai/model-router');
  let activeModel = opts.activeModel || null;
  if (!activeModel) { try { activeModel = router.getActiveModel ? router.getActiveModel() : null; } catch (_) {} }
  return {
    router,
    activeModel,
    openrouterApiKey: activeModel === 'openrouter' ? (opts.openrouterApiKey || null) : null,
  };
}

// S1: the strategy says where the outcomes and the weeks really came from. It used to say "llm"
// whenever the deterministic week reader found anything, even when no model ran.
function _strategyOf(src) {
  if (src.outcomes === 'generated') return src.weeks ? `${src.weeks}+generator` : 'generator';
  if (src.outcomes && src.weeks) return src.outcomes === src.weeks ? src.outcomes : 'mixed';
  return src.outcomes || src.weeks || 'unknown';
}

function _mapWeeks(rawWeeks) {
  return rawWeeks.map(w => {
    const match = reverseMapTopic(w.topics);
    return {
      ...w,
      mappedLevel:      match?.level || null,
      mappedLevelName:  match ? BLOOMS_NAMES[match.level] : null,
      mappedVerbs:      match?.verbs || [],
      matchedKeyword:   match?.matchedKeyword || null,
    };
  });
}

// Statuses, gaps and the overall verdict, shared by the upload and the manual path.
function _report(courseOutcomes, weeklyTopics, outcomesSource) {
  const { outcomes, gaps } = assessOutcomes(courseOutcomes, weeklyTopics);
  const count = (s) => outcomes.filter(o => o.status === s).length;
  const withGaps = count(OUTCOME_STATUS.GAP);
  const toCheck = count(OUTCOME_STATUS.CHECK);
  const notEvaluated = count(OUTCOME_STATUS.NOT_EVALUATED);
  const firmGaps = gaps.filter(g => g.certainty !== CERTAINTY.PART).length;
  // ALIGNED only when every CO was checked and none has a gap or a thing to check. INCOMPLETE: no gap
  // among the COs that could be checked, but some could not. Invented outcomes (S3) are not the
  // course's own: the course's outcomes could not be read, so the extraction failed.
  // SYL-CERTAIN: outcomes that are only "please check" make the verdict MINOR_GAPS at most.
  const overallHealth =
    outcomes.length === 0 || weeklyTopics.length === 0 || outcomesSource === 'generated' ? 'EXTRACTION_FAILED'
    : withGaps === 0 ? (toCheck ? 'MINOR_GAPS' : notEvaluated ? 'INCOMPLETE' : 'ALIGNED')
    : withGaps <= 1 ? 'MINOR_GAPS'
    : 'NEEDS_REVIEW';
  return {
    outcomes, gaps,
    summary: {
      totalCOs:         outcomes.length,
      totalWeeks:       weeklyTopics.length,
      mappedWeeks:      weeklyTopics.filter(w => w.mappedLevel).length,
      gapsFound:        gaps.length,
      firmGaps,                                   // gaps said as fact; gapsFound - firmGaps are "please check"
      overallHealth,
      outcomesAligned:  count(OUTCOME_STATUS.ALIGNED),
      outcomesWithGaps: withGaps,
      outcomesToCheck:  toCheck,
      notEvaluated,
      outcomesSource,
    },
  };
}

function _notEvaluatedNotice(outcomes) {
  const ne = outcomes.filter(o => o.status === OUTCOME_STATUS.NOT_EVALUATED);
  if (!ne.length) return null;
  return `${ne.length} outcome${ne.length === 1 ? '' : 's'} could not be checked against the weekly plan (${ne.map(o => o.code).join(', ')}): ${ne[0].status_reason}`;
}

/**
 * Upload path after text extraction: read the outcomes and the weekly plan from the document's
 * text, then check them. analyzeSyllabus() calls this; the eval calls it directly (no file, no
 * converter) with a model router that is offline.
 *
 * @param {string} rawText
 * @param {object} [opts] — { onProgress, buffer, isDocx, openrouterApiKey, activeModel, modelRouter }
 */
async function analyzeSyllabusText(rawText, opts = {}) {
  const step = (s, d = '') => { try { if (opts.onProgress) opts.onProgress(s, d); } catch (_) {} };
  rawText = typeof rawText === 'string' ? rawText : String(rawText ?? '');
  const routing = _routing(opts);
  const sources = { outcomes: null, weeks: null };
  let modelUsed = null;
  let courseOutcomes = [];
  let rawWeeks = [];

  // ── Strategy 1: LLM extraction (PRIMARY — works on any format) ───────
  step('llm', 'AI is reading the document…');
  const llmResult = await _extractWithLLM(rawText, routing);
  if (llmResult && (llmResult.cos.length > 0 || llmResult.weeks.length > 0)) {
    courseOutcomes = llmResult.cos;
    rawWeeks       = llmResult.weeks;
    sources.outcomes = llmResult.cosBy;
    sources.weeks    = llmResult.weeksBy;
    modelUsed        = llmResult.modelUsed;
    step('llm_done', modelUsed
      ? `AI extracted ${courseOutcomes.length} COs, ${rawWeeks.length} weeks`
      : `No AI model answered; read ${rawWeeks.length} weeks from the text`);
  } else {
    step('llm_done', 'AI extraction returned no usable data, trying structural parsers…');
  }

  // ── Hallucination guard: reject fabricated course-level COs ──────────
  // If the model returned COs but the raw text has no course-level CO header
  // near those codes, the model likely invented them from per-chapter objectives.
  // In that case, clear the COs and surface a diagnostic instead of silently
  // presenting hallucinated data.
  if (courseOutcomes.length > 0) {
    const hasCOHeader = /course\s+outcomes?|learning\s+outcomes?|CLOs?\s*:/i.test(rawText);
    const allLong = courseOutcomes.every(co => co.text && co.text.length > 350);
    if (!hasCOHeader && allLong) {
      console.warn('[syllabus-mapper] Hallucination guard: no CO header found + all COs suspiciously long — clearing fabricated COs');
      courseOutcomes = [];
      sources.outcomes = null;
    }
  }

  // ── Strategy 2: DOCX table-aware (fallback) ──────────────────────────
  // S1: also when the weeks came from flattened text: the table keeps each topic in its own cell.
  if (opts.isDocx && opts.buffer && (courseOutcomes.length === 0 || rawWeeks.length === 0 || sources.weeks === 'text-regex')) {
    step('extract', 'Reading DOCX table structure…');
    const tableResult = await _extractFromDocxTables(Buffer.from(opts.buffer));
    if (tableResult) {
      if (courseOutcomes.length === 0 && tableResult.cos.length > 0) {
        courseOutcomes = tableResult.cos;
        sources.outcomes = 'docx-table';
      }
      if (tableResult.weeks.length > 0 && (rawWeeks.length === 0
          || (sources.weeks === 'text-regex' && tableResult.weeks.length >= 3 && tableResult.weeks.length >= rawWeeks.length))) {
        rawWeeks = tableResult.weeks;
        sources.weeks = 'docx-table';
      }
    }
  }

  // ── Strategy 3: Text-based regex (last-resort fallback) ──────────────
  if (courseOutcomes.length === 0) {
    const textCos = extractCourseOutcomes(rawText);
    if (textCos.length > 0) { courseOutcomes = textCos; sources.outcomes = 'text-regex'; }
  }
  if (rawWeeks.length === 0) {
    const textWeeks = extractWeeklyTopics(rawText);
    if (textWeeks.length > 0) { rawWeeks = textWeeks; sources.weeks = 'text-regex'; }
  }

  // ── Mode 2: The Generator ──
  // If ALL extraction strategies failed to find COs, but successfully found weeks,
  // we trigger the Generator mode to synthesize COs based on the weeks.
  // S3: they are suggestions, never the course's own outcomes: each carries source 'generated', the
  // result says so (summary.outcomesSource, diagnostics.outcomesGenerated, diagnostics.suggestion),
  // they are not checked, and the verdict is EXTRACTION_FAILED, not ALIGNED.
  if (courseOutcomes.length === 0 && rawWeeks.length > 0) {
    step('llm', 'Generator Mode Engaged! Synthesizing COs from schedule…');
    const generatedCos = await _generateCOsWithLLM(rawWeeks, routing);
    if (generatedCos.length > 0) {
      courseOutcomes = generatedCos.map((c, i) => ({ code: _normCode(c.code, i), text: c.text, source: 'generated' }));
      sources.outcomes = 'generated';
      modelUsed = modelUsed || generatedCos[0].generated_by;
      step('llm_done', `Synthesized ${courseOutcomes.length} Course Outcomes`);
    } else {
      step('llm_done', 'Failed to generate Course Outcomes');
    }
  }

  const extractionStrategy = _strategyOf(sources);
  step('extract_done', `Final: ${courseOutcomes.length} COs, ${rawWeeks.length} weeks (strategy: ${extractionStrategy})`);

  // ── Diagnostics for failed extraction ────────────────────────────────
  const generated = sources.outcomes === 'generated';
  const diagnostics = {
    strategy:           extractionStrategy,
    sources:            { outcomes: sources.outcomes, weeks: sources.weeks },
    modelUsed,
    outcomesGenerated:  generated,
    extractedTextChars: rawText.length,
    rawTextPreview:     rawText ? rawText.slice(0, 500) : '',
    cosFound:           generated ? 0 : courseOutcomes.length,
    weeksFound:         rawWeeks.length,
    suggestion:         null,
  };

  if (generated) {
    diagnostics.suggestion = 'No course outcomes could be read from this document, so the AI wrote the outcomes below from the weekly plan. They are suggestions, not this course\'s outcomes, and they were not checked. Paste the course\'s own outcomes with the manual option to check the plan.';
  } else if (courseOutcomes.length === 0 && rawWeeks.length === 0) {
    diagnostics.suggestion = 'The engine could not find Course Outcomes or weekly topics in this document. Try the manual paste option below — copy the CO and weekly content from your document and paste them directly.';
  } else if (courseOutcomes.length === 0) {
    // Check if this looks like a per-chapter objectives document
    const hasChapterObjectives = /chapter\s+\d+|learning\s+objectives?/i.test(rawText);
    diagnostics.suggestion = hasChapterObjectives
      ? 'This document appears to use per-chapter learning objectives rather than unified course-level outcomes. No fabricated COs were generated. Unit-level Bloom\'s mapping is still available below.'
      : 'No Course Outcomes found. Weekly topics extracted successfully. Paste the CO text manually below to complete the analysis.';
  } else if (rawWeeks.length === 0) {
    diagnostics.suggestion = 'No weekly topics found. Course Outcomes extracted successfully. Paste the weekly content manually below to complete the analysis.';
  }

  // ── Reverse-map each week ─────────────────────────────────────────────
  step('map', 'Mapping weekly topics to Bloom\'s levels…');
  const weeklyTopics = _mapWeeks(rawWeeks);
  const mappedCount = weeklyTopics.filter(w => w.mappedLevel).length;
  step('map_done', `Mapped ${mappedCount}/${weeklyTopics.length} weeks`);

  // ── Gap analysis — deterministic (instant, zero inference cost) ──────
  // Coverage against every week, the verb check and the level check (assessOutcomes). No LLM call:
  // runs in milliseconds regardless of document size, which keeps the hero flow inside its budget
  // on 8GB. For units not in the matrix, mappedLevel stays null (shown as unmapped).
  step('gaps', 'Analyzing CO alignment…');
  const report = _report(courseOutcomes, weeklyTopics, generated ? 'generated' : courseOutcomes.length ? 'document' : 'none');
  if (!diagnostics.suggestion) diagnostics.suggestion = _notEvaluatedNotice(report.outcomes);
  step('gaps_done', `Found ${report.gaps.length} gap${report.gaps.length === 1 ? '' : 's'}`);
  step('done', `Analysis complete — ${report.gaps.length} gap${report.gaps.length === 1 ? '' : 's'} found`);

  return {
    courseOutcomes: report.outcomes,
    weeklyTopics,
    alignmentGaps:  report.gaps,
    diagnostics,
    summary: { ...report.summary, strategy: extractionStrategy },
  };
}

// S9: weeks pasted by hand. "Week N: topic", "Weeks 3-4: topic", "Wk 5 - topic", "Lecture 2: topic";
// a wrapped line or a sub-bullet continues the week above it (it used to become an extra week with
// a wrong number); short topics ("Arrays") count; without any labels, one week per line.
const _WEEK_LINE_RE = /^\s*(?:[-–•*]\s*)?(weeks?|wk|lectures?|lec|class(?:es)?|sessions?|units?|modules?|chapters?|lessons?|days?)\.?\s*(\d{1,2})(?:\s*(?:-|–|—|to|&|and|,)\s*(\d{1,2}))?(?!\d)\s*(?:[:.)\]\-–—|]+\s*)?(.*)$/i;
function _parseWeekLines(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(l => l.replace(/\t/g, ' ').trim()).filter(Boolean);
  const labelled = lines.some(l => _WEEK_LINE_RE.test(l));
  const weeks = [];
  let cur = null;
  for (const line of lines) {
    const m = labelled ? line.match(_WEEK_LINE_RE) : null;
    if (m) {
      const word = m[1].toLowerCase();
      const unit = /^w/.test(word) ? 'Week' : /^lec/.test(word) ? 'Lecture' : _cap(word.replace(/(ss)es$/, '$1').replace(/([^s])s$/, '$1'));
      cur = { week: m[3] && m[3] !== m[2] ? `${unit}s ${Number(m[2])}–${Number(m[3])}` : `${unit} ${Number(m[2])}`, topics: m[4].trim() };
      weeks.push(cur);
      continue;
    }
    const bullet = /^[-–•*▪●◦]/.test(line);
    const textLine = line.replace(/^[-–•*▪●◦]\s*/, '');
    if (labelled) {
      if (cur) cur.topics = cur.topics ? `${cur.topics}${bullet ? '; ' : ' '}${textLine}` : textLine;
      continue;   // text before the first label is a heading
    }
    if (/:\s*$/.test(line)) continue;   // "Weekly plan:"
    const n = textLine.match(/^(\d{1,2})\s*[.)]\s+(.*)$/);
    weeks.push({ week: `Week ${n ? Number(n[1]) : weeks.length + 1}`, topics: n ? n[2] : textLine });
  }
  return weeks.filter(w => (w.topics.match(/[a-z]/gi) || []).length >= 3);
}

/**
 * Manual analysis path — the professor pastes raw CO text and weekly topics
 * directly. Used as a fallback when document extraction fails.
 *
 * @param {string} cosText  — raw text containing CO statements
 * @param {string} weeksText — raw text containing weekly topics (one per line)
 * @returns same shape as analyzeSyllabus()
 */
async function analyzeManualInput(cosText, weeksText) {
  // S9: tab-separated rows (pasted from Word), "CO1 - …", numbered lists, one outcome per line
  const courseOutcomes = extractCourseOutcomes(cosText, { wholeText: true });
  const weeklyTopics = _mapWeeks(_parseWeekLines(weeksText));
  const report = _report(courseOutcomes, weeklyTopics, courseOutcomes.length ? 'manual' : 'none');

  let suggestion = null;
  if (!courseOutcomes.length) suggestion = 'No course outcomes could be read from the pasted text. Put each outcome on its own line, for example "CO1: Explain the OSI model."';
  else if (!weeklyTopics.length) suggestion = 'No weekly topics could be read from the pasted text. Put each week on its own line, for example "Week 1: Introduction to networks".';
  else suggestion = _notEvaluatedNotice(report.outcomes);

  return {
    courseOutcomes: report.outcomes,
    weeklyTopics,
    alignmentGaps:  report.gaps,
    diagnostics: {
      strategy: 'manual', sources: { outcomes: 'manual', weeks: 'manual' }, modelUsed: null, outcomesGenerated: false,
      cosFound: courseOutcomes.length, weeksFound: weeklyTopics.length, suggestion,
    },
    summary: { ...report.summary, strategy: 'manual' },
  };
}

module.exports = {
  analyzeSyllabus,
  analyzeSyllabusText,
  analyzeManualInput,
  extractCourseOutcomes,
  extractWeeklyTopics,
  reverseMapTopic,
  detectAlignmentGaps,
  assessOutcomes,
  DOMAIN_TOPIC_MATRIX,
  COVERAGE,
  OUTCOME_STATUS,
  GAP_TYPES,
};
