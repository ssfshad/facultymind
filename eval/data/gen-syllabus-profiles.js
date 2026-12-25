'use strict';
// Generates eval/data/syllabus-profiles.json: invented course profiles (outcomes + weekly plan) with
// labelled Syllabus Doctor gaps, for eval/components/syllabus-gaps.js (QUALITY.md: precision AND
// recall >= 90%). Invented on purpose: no real course profile, no student data, safe to commit.
//   node eval/data/gen-syllabus-profiles.js
//
// Labelling rules (one annotator, the engine's author: expect real profiles to score lower):
//   NOT_COVERED    none of the topics the outcome names is taught in any week.
//   NON_MEASURABLE the outcome is built on an unobservable verb (understand, know, learn,
//                  appreciate, be familiar with, gain experience/knowledge/exposure ...).
//   WRONG_LEVEL    the outcome only asks to remember/understand (define, list, state, name, recall)
//                  content that the weeks teach as hands-on work (design, implement, solve, analyse),
//                  i.e. at least two Bloom levels below what is taught.
//   '?TYPE'        ambiguous: reasonable annotators could disagree. Excluded from precision and
//                  recall for that type, but counted and listed (QUALITY.md rule 6).
// Each profile is rendered twice: as a manual paste (one "CO1: ..." / "Week 1: ..." per line,
// already extracted) and as raw document text in one of five layouts seen in course profiles:
//   inline    "CO1: text" and "Week 1: topics" lines (some wrapped)
//   diu       a DIU course-profile DOCX read as plain text (mammoth): one table cell per paragraph,
//             the topic cell BEFORE the "Week N" cell, then teaching method, CO and assessment cells
//   markdown  what the MarkItDown converter returns for the same DOCX (pipe tables)
//   clo       "Course Learning Outcomes (CLOs)" with "CLO1" alone on a line, "Week 1 - topics"
//   numbered  outcomes as a numbered list under "Course Outcomes:", "Week 1" alone, topic below
// The dev/test split is by profile, fixed seed, 70/30, and is frozen inside the JSON (the component
// refuses to run if the profile ids change without a deliberate new split).

const fs = require('fs');
const path = require('path');

const SEED = 20261225;

// weeks: a string is one week; { span: 2, t: '...' } is a two-week row ("Weeks 4-5").
// outcomes: [code, text, ...labels]
const PROFILES = [
  { id: 'sp01', subject: 'computing', code: 'CSE221', title: 'Data Structures', layout: 'inline',
    weeks: ['Introduction to data structures; asymptotic notation and complexity analysis',
      'Arrays and array operations; two-dimensional arrays', 'Singly linked lists: insertion, deletion and traversal',
      'Doubly and circular linked lists', 'Stacks: array and linked implementations; expression evaluation',
      'Queues, circular queues and priority queues', 'Recursion and recursive problem solving', 'Midterm examination',
      'Binary trees and tree traversals', 'Binary search trees: search, insertion and deletion', 'Heaps and heap sort',
      'Graph representation; breadth-first and depth-first search', 'Sorting algorithms: insertion, merge and quick sort',
      'Hashing and collision resolution'],
    outcomes: [
      ['CO1', 'Analyze the time and space complexity of algorithms using asymptotic notation.'],
      ['CO2', 'Implement linked lists, stacks and queues to solve computational problems.'],
      ['CO3', 'Design efficient file organizations using B+ trees and external sorting.', 'NOT_COVERED'],
      ['CO4', 'Apply tree and graph traversal algorithms to solve search problems.'],
      ['CO5', 'List the operations of stacks and queues.', 'WRONG_LEVEL']] },

  { id: 'sp02', subject: 'computing', code: 'CSE215', title: 'Object Oriented Programming', layout: 'diu',
    weeks: ['Introduction to object-oriented programming; classes and objects in Java', 'Constructors, methods and access modifiers',
      'Encapsulation and static members', 'Inheritance and method overriding', 'Polymorphism; abstract classes and interfaces',
      'Exception handling', 'Java collections: ArrayList, HashMap and iterators', 'Midterm examination',
      'File input and output with streams', 'Generics', 'GUI programming with JavaFX; event handling', 'Multithreading basics',
      'Project work: building a small Java application'],
    outcomes: [
      ['CO1', 'Explain the core principles of object-oriented programming such as encapsulation, inheritance and polymorphism.'],
      ['CO2', 'Design small applications using design patterns such as Singleton, Factory and Observer.', 'NOT_COVERED'],
      ['CO3', 'Apply exception handling, collections and generics to write robust Java programs.'],
      ['CO4', 'Understand the basics of multithreading in Java.', 'NON_MEASURABLE'],
      ['CO5', 'Develop event-driven GUI applications using JavaFX.']] },

  { id: 'sp03', subject: 'computing', code: 'CSE311', title: 'Database Management Systems', layout: 'markdown',
    weeks: ['Introduction to database systems; DBMS architecture', 'Entity-relationship modelling and ER diagrams',
      'Relational model and relational algebra', 'SQL: data definition and basic queries', 'SQL: joins, subqueries and aggregate functions',
      'Functional dependencies', 'Normalization: 1NF, 2NF, 3NF and BCNF; decomposing relational schemas', 'Midterm examination',
      'Transactions and ACID properties', 'Concurrency control: locking and timestamp ordering', 'Indexing with B+ trees and hashing',
      'Query processing and optimization', 'Database recovery techniques',
      'Lab project: designing and implementing a database application'],
    outcomes: [
      ['CO1', 'Design entity-relationship models for given database requirements.'],
      ['CO2', 'Write SQL queries using joins, subqueries and aggregate functions.'],
      ['CO3', 'Define the normal forms from 1NF to BCNF.', 'WRONG_LEVEL'],
      ['CO4', 'Explain transaction management, concurrency control and recovery.'],
      ['CO5', 'Evaluate NoSQL data stores such as MongoDB and Cassandra for big data applications.', 'NOT_COVERED']] },

  { id: 'sp04', subject: 'computing', code: 'CSE314', title: 'Computer Networks', layout: 'clo',
    weeks: ['Introduction to computer networks; network types and topologies', 'OSI and TCP/IP reference models',
      'Physical layer: transmission media and signal encoding', 'Data link layer: framing, error detection and correction',
      'Medium access control and Ethernet', 'Network layer: IPv4 addressing and subnetting exercises',
      'Routing algorithms: distance vector and link state', 'IPv6 and network address translation',
      'Transport layer: UDP and TCP; flow and congestion control', 'Application layer: DNS, HTTP and email protocols',
      'Network security basics: firewalls and VPNs', 'Lab: configuring routers and switches in Packet Tracer'],
    outcomes: [
      ['CLO1', 'Describe the layered architecture of the OSI and TCP/IP models.'],
      ['CLO2', 'State the classes of IPv4 addresses.', 'WRONG_LEVEL'],
      ['CLO3', 'Analyze the performance of distance vector and link state routing algorithms.'],
      ['CLO4', 'Configure routers and switches to build small networks.'],
      ['CLO5', 'Design wireless sensor networks for IoT deployments.', 'NOT_COVERED']] },

  { id: 'sp05', subject: 'computing', code: 'CSE323', title: 'Operating Systems', layout: 'inline',
    weeks: ['Introduction to operating systems; system calls', 'Processes and the process control block',
      'Threads and multithreading models', { span: 2, t: 'CPU scheduling algorithms: FCFS, SJF, round robin and priority' },
      'Process synchronization; the critical section problem and semaphores',
      { t: "Deadlocks: prevention, avoidance with the banker's algorithm, and detection", wrap: 58 }, 'Midterm examination',
      'Memory management: paging and segmentation', 'Virtual memory and page replacement algorithms',
      'File systems and directory structure', 'Disk scheduling', 'Lab: Linux shell commands and process management'],
    outcomes: [
      ['CO1', 'Explain the role of an operating system in managing processes and resources.'],
      ['CO2', 'Compare CPU scheduling algorithms using waiting time and turnaround time.'],
      ['CO3', 'Gain knowledge of distributed operating systems and cloud virtualization.', 'NON_MEASURABLE', 'NOT_COVERED'],
      ['CO4', "Solve synchronization and deadlock problems using semaphores and the banker's algorithm."],
      ['CO5', 'Evaluate page replacement algorithms for virtual memory systems.']] },

  { id: 'sp06', subject: 'computing', code: 'SWE331', title: 'Software Engineering', layout: 'diu',
    weeks: ['Software process models: waterfall, incremental and spiral', 'Agile methods: Scrum and Kanban',
      'Requirements engineering: elicitation and specification', 'Use case modelling and UML diagrams',
      'Software architecture and design principles', 'Object-oriented design with class and sequence diagrams',
      'Software testing: unit, integration and system testing', 'Midterm examination',
      'Test case design: black box and white box techniques', 'Software project management: effort estimation and scheduling',
      'Risk management', 'Configuration management and version control with Git', 'Software maintenance and evolution'],
    outcomes: [
      ['CO1', 'Compare software process models for different project situations.'],
      ['CO2', 'Prepare a software requirements specification for a given problem.'],
      ['CO3', 'Know the ethical and professional responsibilities of software engineers.', 'NON_MEASURABLE', 'NOT_COVERED'],
      ['CO4', 'Design test cases using black box and white box techniques.'],
      ['CO5', 'Estimate project effort and schedule using standard estimation models.']] },

  { id: 'sp07', subject: 'computing', code: 'CSE412', title: 'Web Programming', layout: 'markdown',
    weeks: ['How the web works: HTTP, browsers and web servers', 'HTML5 document structure and semantic elements',
      'CSS selectors, the box model and page layout', 'Responsive design with Flexbox and media queries', 'JavaScript fundamentals',
      'DOM manipulation and event handling', 'Asynchronous JavaScript: fetch and promises', 'Midterm examination',
      'Server-side programming with Node.js and Express', 'REST APIs and JSON', 'Connecting web applications to MySQL databases',
      'Authentication, sessions and web security', 'Deploying a web application to a cloud host', 'Final project presentation'],
    outcomes: [
      ['CO1', 'Build responsive web pages using HTML5 and CSS.'],
      ['CO2', 'State the names of common HTML tags and CSS properties.', 'WRONG_LEVEL'],
      ['CO3', 'Develop interactive client-side features with JavaScript and the DOM.'],
      ['CO4', 'Implement RESTful services using Node.js and Express.'],
      ['CO5', 'Apply search engine optimization techniques to improve website ranking.', 'NOT_COVERED'],
      ['CO6', 'Secure web applications against common attacks such as SQL injection and cross-site scripting.', '?NOT_COVERED']] },

  { id: 'sp08', subject: 'computing', code: 'CSE417', title: 'Artificial Intelligence', layout: 'numbered',
    weeks: ['Introduction to AI and intelligent agents', 'Uninformed search: BFS, DFS and uniform cost search',
      'Informed search: greedy best-first and A* search', 'Adversarial search: minimax and alpha-beta pruning',
      'Constraint satisfaction problems', 'Propositional logic and inference', 'First-order logic', 'Midterm examination',
      'Uncertainty and Bayesian networks', 'Introduction to machine learning; decision trees', 'Neural networks and the perceptron',
      'Lab: implementing search algorithms in Python'],
    outcomes: [
      ['CO1', 'Apply uninformed and informed search algorithms to solve problems.'],
      ['CO2', 'List the steps of the minimax algorithm.', 'WRONG_LEVEL'],
      ['CO3', 'Represent knowledge using propositional and first-order logic.'],
      ['CO4', 'Develop natural language processing pipelines for sentiment analysis.', 'NOT_COVERED'],
      ['CO5', 'Construct decision trees and simple neural networks for classification tasks.']] },

  { id: 'sp09', subject: 'computing', code: 'CSE331', title: 'Theory of Computation', layout: 'inline',
    weeks: ['Mathematical preliminaries: sets, relations and proof techniques',
      'Deterministic finite automata: designing DFAs for given languages',
      'Nondeterministic finite automata and NFA to DFA conversion', 'Regular expressions and regular languages',
      'Pumping lemma for regular languages', 'Context-free grammars and derivations', 'Pushdown automata', 'Midterm examination',
      'Turing machines', 'Decidability and the halting problem', 'Complexity classes P and NP'],
    outcomes: [
      ['CO1', 'Define finite automata and regular languages.', 'WRONG_LEVEL'],
      ['CO2', 'Convert between regular expressions, NFA and DFA.'],
      ['CO3', 'Construct context-free grammars and pushdown automata for given languages.'],
      ['CO4', 'Prove that a language is not regular using the pumping lemma.'],
      ['CO5', 'Implement a lexical analyzer and parser for a small programming language.', 'NOT_COVERED']] },

  { id: 'sp10', subject: 'electronics', code: 'EEE101', title: 'Electrical Circuits I', layout: 'diu',
    weeks: ['Circuit variables and circuit elements; independent and dependent sources', "Ohm's law and Kirchhoff's laws",
      'Series and parallel resistive circuits; voltage and current division', 'Nodal analysis and supernodes: solving resistive circuits',
      'Mesh analysis and supermeshes', "Thevenin's and Norton's theorems", 'Superposition and source transformation',
      'Maximum power transfer', 'Midterm examination', 'Capacitors and inductors',
      'First-order RC and RL circuits: natural and step response', 'Sinusoids and phasors',
      'Sinusoidal steady-state analysis using phasors', 'AC power analysis'],
    outcomes: [
      ['CO1', "State Kirchhoff's laws and the network theorems.", 'WRONG_LEVEL'],
      ['CO2', 'Analyze the transient response of first-order RC and RL circuits.'],
      ['CO3', 'Analyze AC circuits in the sinusoidal steady state using phasors.'],
      ['CO4', 'Design three-phase power distribution systems for industrial plants.', 'NOT_COVERED'],
      ['CO5', 'Explain the operating principle of DC motors and generators.', 'NOT_COVERED']] },

  { id: 'sp11', subject: 'electronics', code: 'EEE203', title: 'Electronic Devices and Circuits', layout: 'markdown',
    weeks: ['Semiconductor physics: intrinsic and extrinsic semiconductors', 'PN junction diode characteristics',
      'Diode applications: rectifiers, clippers and clampers', 'Zener diodes and voltage regulation',
      'Bipolar junction transistor operation', 'BJT biasing and bias stability', 'Small-signal BJT amplifiers', 'Midterm examination',
      'Field-effect transistors: JFET and MOSFET', 'MOSFET amplifiers', 'Frequency response of amplifiers',
      'Lab: building and testing a regulated power supply'],
    outcomes: [
      ['CO1', 'Explain the operation of PN junction diodes and transistors.'],
      ['CO2', 'Design rectifier and regulator circuits for a given specification.'],
      ['CO3', 'Analyze BJT and MOSFET amplifier circuits using small-signal models.'],
      ['CO4', 'List the types of diodes.', 'WRONG_LEVEL'],
      ['CO5', 'Evaluate operational amplifier circuits such as integrators and differentiators.', 'NOT_COVERED']] },

  { id: 'sp12', subject: 'electronics', code: 'EEE211', title: 'Digital Logic Design', layout: 'inline',
    weeks: ['Number systems and binary codes', 'Boolean algebra and logic gates', 'Simplification of Boolean functions using Karnaugh maps',
      'Combinational logic design: adders and subtractors', 'Multiplexers, demultiplexers, encoders and decoders',
      'Latches and flip-flops', 'Analysis of synchronous sequential circuits', 'Midterm examination', 'Registers and counters',
      'Design of synchronous counters', 'Finite state machine design', 'Memories and programmable logic devices'],
    outcomes: [
      ['CO1', 'Simplify Boolean functions using Boolean algebra and Karnaugh maps.'],
      ['CO2', 'Design combinational circuits such as adders, multiplexers and decoders.'],
      ['CO3', 'Learn the history of digital computers.', 'NON_MEASURABLE', 'NOT_COVERED'],
      ['CO4', 'Design synchronous sequential circuits using flip-flops and state machines.'],
      ['CO5', 'Describe the organization of memories and programmable logic devices.']] },

  { id: 'sp13', subject: 'electronics', code: 'EEE301', title: 'Signals and Systems', layout: 'numbered',
    weeks: ['Classification of signals and systems', 'Elementary signals and operations on signals',
      'Linear time-invariant systems and convolution', 'Properties of LTI systems', 'Fourier series of periodic signals',
      'Fourier transform and its properties', 'Sampling theorem and aliasing', 'Midterm examination', 'Laplace transform',
      'Transfer functions and system analysis with the Laplace transform', 'The z-transform',
      'MATLAB lab: convolution and Fourier analysis'],
    outcomes: [
      ['CO1', 'Classify signals and systems based on their properties.'],
      ['CO2', 'Compute the convolution of continuous-time and discrete-time signals.'],
      ['CO3', 'Analyze signals in the frequency domain using Fourier series and the Fourier transform.'],
      ['CO4', 'Apply the Laplace transform and z-transform to analyze LTI systems.'],
      ['CO5', 'Design digital FIR and IIR filters for audio processing.', 'NOT_COVERED']] },

  { id: 'sp14', subject: 'electronics', code: 'CSE316', title: 'Microprocessors and Interfacing', layout: 'diu',
    weeks: ['Introduction to microprocessors; 8086 architecture', '8086 addressing modes',
      '8086 instruction set: data transfer and arithmetic instructions', 'Logical, branch and loop instructions',
      'Assembly language programming with EMU8086', 'Stack, procedures and macros', 'Interrupts and interrupt service routines',
      'Midterm examination', 'Memory interfacing', 'Programmable peripheral interface 8255',
      'Timer 8254 and serial communication with the 8251', 'Introduction to microcontrollers and Arduino',
      'Lab: interfacing LEDs, keypads and seven-segment displays'],
    outcomes: [
      ['CO1', 'Describe the architecture and addressing modes of the 8086 microprocessor.'],
      ['CO2', 'Write assembly language programs for arithmetic and logical operations.'],
      ['CO3', 'Develop embedded applications on ARM Cortex-M microcontrollers using an RTOS.', 'NOT_COVERED'],
      ['CO4', 'Interface memory and peripheral devices with the 8086.'],
      ['CO5', 'Explain interrupt handling in the 8086.']] },

  { id: 'sp15', subject: 'electronics', code: 'ETE307', title: 'Communication Engineering', layout: 'markdown',
    weeks: ['Elements of a communication system; noise', 'Signal spectra and bandwidth', 'Amplitude modulation: DSB-SC and SSB',
      'AM transmitters and superheterodyne receivers', 'Frequency and phase modulation', 'FM generation and demodulation',
      'Sampling and pulse modulation: PAM, PWM and PPM', 'Midterm examination', 'Pulse code modulation and quantization',
      'Digital modulation: ASK, FSK and PSK', 'Multiplexing: FDM and TDM', 'Information theory basics and channel capacity'],
    outcomes: [
      ['CO1', 'Analyze amplitude and frequency modulation systems in the time and frequency domains.'],
      ['CO2', 'Students will appreciate the role of communication engineers in society.', 'NON_MEASURABLE', 'NOT_COVERED'],
      ['CO3', 'Compare analog and digital modulation techniques in terms of bandwidth and noise performance.'],
      ['CO4', 'Explain pulse code modulation and quantization.'],
      ['CO5', 'Design optical fiber links for long-distance communication.', 'NOT_COVERED']] },

  { id: 'sp16', subject: 'electronics', code: 'EEE315', title: 'Control Systems', layout: 'clo',
    weeks: ['Introduction to control systems: open-loop and closed-loop control', 'Mathematical modelling of physical systems',
      'Transfer functions and block diagram reduction', "Signal flow graphs and Mason's gain formula",
      'Time response of first- and second-order systems', 'Steady-state error analysis', 'Stability and the Routh-Hurwitz criterion',
      'Midterm examination', 'Root locus technique', 'Frequency response and Bode plots', 'Nyquist stability criterion',
      'PID controllers and controller tuning'],
    outcomes: [
      ['CLO1', 'Develop mathematical models of physical systems using transfer functions.'],
      ['CLO2', 'Analyze the time response and stability of feedback control systems.'],
      ['CLO3', 'Design state-space observers for multivariable systems.', 'NOT_COVERED'],
      ['CLO4', 'Design PID controllers to meet performance specifications.'],
      ['CLO5', 'Sketch root locus and Bode plots for given transfer functions.']] },

  { id: 'sp17', subject: 'electronics', code: 'EEE205', title: 'Electrical Machines I', layout: 'inline',
    weeks: ['Magnetic circuits and magnetic materials', 'Single-phase transformer construction and operation',
      'Transformer equivalent circuit and phasor diagram',
      { t: 'Open-circuit and short-circuit tests; efficiency and voltage regulation', wrap: 50 },
      'Three-phase transformer connections', 'Autotransformers and instrument transformers',
      'DC machine construction and working principle', 'Midterm examination', 'DC generators: types and characteristics',
      'DC motors: speed control and starting', 'Losses and efficiency of DC machines', 'Lab: load test of a DC shunt motor'],
    outcomes: [
      ['CO1', 'Analyze the performance of single-phase and three-phase transformers.'],
      ['CO2', 'Name the parts of a transformer.', 'WRONG_LEVEL'],
      ['CO3', 'Determine transformer efficiency and regulation from open-circuit and short-circuit tests.'],
      ['CO4', 'Analyze induction motor performance using the equivalent circuit.', 'NOT_COVERED'],
      ['CO5', 'Be familiar with the safety rules of electrical laboratories.', 'NON_MEASURABLE', 'NOT_COVERED'],
      ['CO6', 'Explain the construction and working principle of DC machines.']] },

  { id: 'sp18', subject: 'mathematics', code: 'MAT101', title: 'Calculus I', layout: 'diu',
    weeks: ['Functions, graphs and inverse functions', 'Limits and continuity', 'Derivatives and differentiation rules',
      'Chain rule and implicit differentiation', 'Applications of derivatives: maxima, minima and curve sketching',
      "Mean value theorem and L'Hopital's rule", 'Midterm examination', 'Antiderivatives and indefinite integrals',
      'Techniques of integration: substitution and integration by parts',
      'Definite integrals and the fundamental theorem of calculus', 'Area between curves and volumes of revolution',
      'Improper integrals'],
    outcomes: [
      ['CO1', 'Evaluate limits and determine the continuity of functions.'],
      ['CO2', 'Solve systems of linear equations using Gaussian elimination.', 'NOT_COVERED'],
      ['CO3', 'Compute derivatives using differentiation rules and apply them to optimization problems.'],
      ['CO4', 'Evaluate definite and indefinite integrals using standard techniques.'],
      ['CO5', 'Apply integrals to find areas between curves and volumes of solids.']] },

  { id: 'sp19', subject: 'mathematics', code: 'MAT211', title: 'Linear Algebra', layout: 'inline',
    weeks: ['Systems of linear equations and Gaussian elimination', 'Matrix operations and inverses',
      'Determinants and their properties', 'Vector spaces and subspaces', 'Linear independence, basis and dimension',
      'Rank and nullity', 'Midterm examination', 'Linear transformations', 'Eigenvalues and eigenvectors', 'Diagonalization',
      'Inner product spaces and orthogonality', 'Gram-Schmidt process and least squares'],
    outcomes: [
      ['CO1', 'Understand linear algebra.', 'NON_MEASURABLE', '?NOT_COVERED'],
      ['CO2', 'Solve systems of linear equations using matrix methods.'],
      ['CO3', 'Determine bases and dimensions of vector spaces.'],
      ['CO4', 'Compute eigenvalues and eigenvectors and diagonalize matrices.'],
      ['CO5', 'Apply the Gram-Schmidt process to construct orthonormal bases.']] },

  { id: 'sp20', subject: 'mathematics', code: 'MAT205', title: 'Discrete Mathematics', layout: 'markdown',
    weeks: ['Propositional logic and truth tables', 'Predicates and quantifiers', 'Rules of inference and methods of proof',
      'Mathematical induction and recursion', 'Sets, functions and relations', 'Equivalence relations and partial orders',
      'Midterm examination', 'Counting: permutations and combinations', 'Pigeonhole principle and inclusion-exclusion',
      'Recurrence relations', 'Graphs: paths, circuits and connectivity', 'Trees and spanning trees'],
    outcomes: [
      ['CO1', 'Construct truth tables for propositional logic statements.'],
      ['CO2', 'Apply mathematical induction to prove properties of integers.'],
      ['CO3', 'Analyze the security of public-key cryptosystems such as RSA.', 'NOT_COVERED'],
      ['CO4', 'Solve counting problems using permutations, combinations and the pigeonhole principle.'],
      ['CO5', 'Model real-world problems using graphs and trees.'],
      ['CO6', 'Specify and manipulate sets, functions and relations.']] },

  { id: 'sp21', subject: 'mathematics', code: 'STA201', title: 'Probability and Statistics', layout: 'numbered',
    weeks: ['Descriptive statistics: computing measures of central tendency and dispersion', 'Probability axioms and counting rules',
      "Conditional probability and Bayes' theorem", 'Discrete random variables: binomial and Poisson distributions',
      'Continuous random variables: normal and exponential distributions', 'Joint distributions and expectation',
      'Midterm examination', 'Sampling distributions and the central limit theorem', 'Confidence intervals',
      { span: 2, t: 'Hypothesis testing: z-tests, t-tests and chi-square tests' }, 'Correlation and simple linear regression'],
    outcomes: [
      ['CO1', 'Recall the definitions of mean, median and mode.', 'WRONG_LEVEL'],
      ['CO2', "Calculate probabilities using conditional probability and Bayes' theorem."],
      ['CO3', 'Apply binomial, Poisson and normal distributions to model random phenomena.'],
      ['CO4', 'Construct confidence intervals and perform hypothesis tests.'],
      ['CO5', 'Fit simple linear regression models and interpret correlation coefficients.']] },

  { id: 'sp22', subject: 'mathematics', code: 'MAT301', title: 'Numerical Methods', layout: 'clo',
    weeks: ['Errors in numerical computation', 'Roots of equations: bisection and false position methods',
      'Newton-Raphson and secant methods', 'Solving linear systems: Gauss elimination and LU decomposition',
      'Iterative methods: Jacobi and Gauss-Seidel', 'Interpolation with Newton and Lagrange polynomials', 'Midterm examination',
      'Curve fitting by least squares', 'Numerical differentiation', "Numerical integration: trapezoidal and Simpson's rules",
      'Ordinary differential equations: Euler and Runge-Kutta methods', 'Lab: implementing numerical methods in MATLAB'],
    outcomes: [
      ['CLO1', 'Apply bracketing and open methods to find roots of nonlinear equations.'],
      ['CLO2', 'Analyze the convergence of finite element methods for partial differential equations.', 'NOT_COVERED'],
      ['CLO3', 'Solve linear systems using direct and iterative methods.'],
      ['CLO4', 'Construct interpolating polynomials and least-squares fits for experimental data.'],
      ['CLO5', 'Implement numerical integration and ODE solvers in MATLAB.']] },

  { id: 'sp23', subject: 'mathematics', code: 'MAT221', title: 'Ordinary Differential Equations', layout: 'inline',
    weeks: ['Introduction to differential equations and their classification', 'First-order separable equations',
      'Linear first-order equations and integrating factors', 'Exact equations',
      'Applications of first-order equations: growth, decay and mixing problems',
      'Second-order linear homogeneous equations with constant coefficients', 'Midterm examination',
      'Non-homogeneous equations: method of undetermined coefficients', 'Variation of parameters', 'Laplace transforms',
      'Solving initial value problems with Laplace transforms', 'Power series solutions'],
    outcomes: [
      ['CO1', 'Solve first-order differential equations using separation of variables and integrating factors.'],
      ['CO2', 'Model growth, decay and mixing problems with first-order equations.'],
      ['CO3', 'Solve second-order linear equations with constant coefficients.'],
      ['CO4', 'Use Laplace transforms to solve initial value problems.']] },

  { id: 'sp24', subject: 'business', code: 'ACT101', title: 'Principles of Accounting', layout: 'diu',
    weeks: ['Accounting concepts and the accounting equation', 'Recording business transactions: journal entries',
      'Posting to the ledger and preparing a trial balance', 'Adjusting entries',
      'Preparing financial statements: income statement and balance sheet', 'Completing the accounting cycle and closing entries',
      'Midterm examination', 'Accounting for merchandising operations',
      { span: 2, t: 'Inventory valuation: FIFO, LIFO and weighted average' }, 'Cash control and bank reconciliation',
      'Accounts receivable and bad debts', 'Depreciation of plant assets'],
    outcomes: [
      ['CO1', 'Record business transactions using the double-entry system.'],
      ['CO2', 'Prepare financial statements from an adjusted trial balance.'],
      ['CO3', 'Evaluate capital budgeting decisions using net present value.', 'NOT_COVERED'],
      ['CO4', 'Apply inventory valuation methods such as FIFO and LIFO.'],
      ['CO5', 'Prepare bank reconciliation statements.']] },

  { id: 'sp25', subject: 'business', code: 'MKT201', title: 'Principles of Marketing', layout: 'diu',
    weeks: ['Core marketing concepts and the marketing environment', 'Consumer buying behaviour',
      'Market segmentation, targeting and positioning', 'The marketing research process',
      'Product decisions and the product life cycle', 'Branding and brand equity', 'Midterm examination', 'Pricing strategies',
      'Distribution channels and retailing', 'Integrated marketing communications and advertising',
      'Digital and social media marketing', 'Case study: preparing a marketing plan'],
    outcomes: [
      ['CO1', 'Know the 4Ps of marketing.', 'NON_MEASURABLE'],
      ['CO2', 'Analyze consumer buying behaviour and the factors that influence it.'],
      ['CO3', 'Develop segmentation, targeting and positioning strategies for a product.'],
      ['CO4', 'Design an integrated marketing communication campaign.'],
      ['CO5', 'Formulate pricing strategies for new products.']] },

  { id: 'sp26', subject: 'business', code: 'FIN301', title: 'Financial Management', layout: 'inline',
    weeks: ['Goals of financial management and financial markets', 'Time value of money', 'Bond and stock valuation',
      { t: 'Risk and return; the capital asset pricing model', wrap: 18 },
      'Capital budgeting techniques: NPV, IRR and payback period', 'Cash flow estimation for capital projects',
      'Midterm examination', 'Cost of capital', 'Capital structure and leverage', 'Dividend policy', 'Working capital management',
      'Financial ratio analysis'],
    outcomes: [
      ['CO1', 'Apply time value of money concepts to value bonds and stocks.'],
      ['CO2', 'Evaluate investment projects using NPV, IRR and payback period.'],
      ['CO3', 'Calculate the weighted average cost of capital.'],
      ['CO4', 'Analyze international exchange rate risk and hedging strategies.', 'NOT_COVERED'],
      ['CO5', 'Describe the factors that influence dividend policy.']] },

  { id: 'sp27', subject: 'business', code: 'MGT211', title: 'Organizational Behaviour', layout: 'clo',
    weeks: ['Introduction to organizational behaviour', 'Individual differences: personality and values',
      'Perception and individual decision making', 'Theories of motivation', 'Groups and teams',
      'Communication in organizations', 'Midterm examination', 'Leadership theories and styles',
      'Power and organizational politics', 'Conflict and negotiation', 'Organizational culture',
      'Organizational change and stress management'],
    outcomes: [
      ['CLO1', 'Prepare a business plan for a start-up venture.', 'NOT_COVERED'],
      ['CLO2', 'Explain theories of motivation and their application in the workplace.'],
      ['CLO3', 'Analyze group dynamics and team effectiveness.'],
      ['CLO4', 'Evaluate leadership styles for different organizational situations.'],
      ['CLO5', 'Apply negotiation techniques to resolve workplace conflicts.']] },

  { id: 'sp28', subject: 'business', code: 'BUS205', title: 'Business Communication', layout: 'numbered',
    weeks: ['The communication process and barriers to communication', 'Principles of business writing',
      'Writing routine emails and memos', 'Business letters: inquiry, order and complaint letters', 'Writing persuasive messages',
      'Report writing: structure and formats', 'Midterm examination', 'Writing business proposals', 'Oral presentation skills',
      'Conducting meetings and writing minutes', 'Job application letters and CVs', 'Interview skills'],
    outcomes: [
      ['CO1', 'Write clear routine business messages such as emails and memos.'],
      ['CO2', 'Compose formal business letters for different purposes.'],
      ['CO3', 'Develop an understanding of intercultural communication.', 'NON_MEASURABLE', 'NOT_COVERED'],
      ['CO4', 'Prepare structured business reports and proposals.'],
      ['CO5', 'Deliver effective oral presentations.']] },

  { id: 'sp29', subject: 'business', code: 'ECO101', title: 'Principles of Microeconomics', layout: 'markdown',
    weeks: ['Scarcity, choice and opportunity cost', 'Demand and supply', 'Market equilibrium and price controls',
      'Elasticity of demand and supply', 'Consumer behaviour: utility and indifference curves',
      'Production function and returns to scale', 'Midterm examination', 'Short-run and long-run cost curves',
      'Perfect competition', 'Monopoly', 'Monopolistic competition and oligopoly', 'Factor markets'],
    outcomes: [
      ['CO1', 'Apply demand and supply analysis to explain market equilibrium.'],
      ['CO2', 'Calculate the price elasticity of demand and interpret the results.'],
      ['CO3', 'Analyze consumer choice using utility and indifference curves.'],
      ['CO4', 'Compare market structures such as perfect competition, monopoly and oligopoly.'],
      ['CO5', 'Evaluate the effects of fiscal and monetary policy on inflation and unemployment.', 'NOT_COVERED']] },

  { id: 'sp30', subject: 'business', code: 'HRM301', title: 'Human Resource Management', layout: 'inline',
    weeks: ['Introduction to human resource management', 'Job analysis and job design', 'Human resource planning',
      'Recruitment and selection', 'Training and development', 'Performance appraisal', 'Midterm examination',
      'Compensation management', 'Employee relations and labour law in Bangladesh', 'Occupational health and safety',
      'Career management', 'Case studies in human resource management'],
    outcomes: [
      ['CO1', 'Conduct job analysis and prepare job descriptions.'],
      ['CO2', 'Design recruitment and selection processes for an organization.'],
      ['CO3', 'Evaluate performance appraisal methods.'],
      ['CO4', 'Develop compensation plans that are fair and competitive.'],
      ['CO5', 'Describe the labour laws that govern employment in Bangladesh.'],
      ['CO6', 'Apply the concepts learned to solve problems.', '?NOT_COVERED']] },

  { id: 'sp31', subject: 'language', code: 'ENG101', title: 'English Composition', layout: 'markdown',
    weeks: ['The writing process: prewriting, drafting and revising', 'Sentence structure and common sentence errors',
      'Paragraph development and coherence', 'Thesis statements and essay organization', 'Narrative and descriptive essays',
      'Midterm examination', 'Argumentative essays and logical fallacies', 'Summarizing and paraphrasing sources',
      'Citation and referencing in APA style', 'Writing a research paper', 'Peer review and editing workshop'],
    outcomes: [
      ['CO1', 'Write coherent paragraphs with clear topic sentences.'],
      ['CO2', 'List the parts of an argumentative essay.', 'WRONG_LEVEL'],
      ['CO3', 'Paraphrase and summarize academic sources without plagiarism.'],
      ['CO4', 'Cite sources correctly using APA style.'],
      ['CO5', "Analyze the themes of Shakespeare's tragedies.", 'NOT_COVERED'],
      ['CO6', 'Compose argumentative essays with a clear thesis and supporting evidence.']] },

  { id: 'sp32', subject: 'language', code: 'ENG205', title: 'Public Speaking', layout: 'diu',
    weeks: ['Introduction to public speaking and managing speech anxiety', 'Audience analysis',
      'Selecting and researching speech topics', 'Organizing and outlining speeches', 'Introductions and conclusions',
      'Language and style in speeches', 'Midterm examination', 'Delivery: voice and body language', 'Using visual aids',
      { span: 2, t: 'Informative speaking' }, 'Persuasive speaking', 'Final speeches and peer evaluation'],
    outcomes: [
      ['CO1', 'Analyze an audience to adapt a speech.'],
      ['CO2', 'Organize speeches with effective introductions, bodies and conclusions.'],
      ['CO3', 'Deliver informative and persuasive speeches with confidence.'],
      ['CO4', 'Gain exposure to debating competitions.', 'NON_MEASURABLE', 'NOT_COVERED'],
      ['CO5', 'Use visual aids effectively in presentations.']] },

  { id: 'sp33', subject: 'language', code: 'ENG111', title: 'English Grammar and Usage', layout: 'inline',
    weeks: ['Parts of speech', 'Nouns, pronouns and agreement', 'Verb tenses: simple and progressive forms', 'Perfect tenses',
      'Subject-verb agreement', 'Modal verbs', 'Midterm examination', 'Active and passive voice', 'Direct and indirect speech',
      'Clauses and complex sentences', 'Punctuation', 'Common grammatical errors and editing practice'],
    outcomes: [
      ['CO1', 'Identify the parts of speech in English sentences.'],
      ['CO2', 'Use verb tenses correctly in written and spoken English.'],
      ['CO3', 'Transform sentences between active and passive voice and between direct and indirect speech.'],
      ['CO4', 'Construct complex sentences using appropriate clauses and punctuation.'],
      ['CO5', 'Edit texts to correct common grammatical errors.']] },

  { id: 'sp34', subject: 'language', code: 'ENG301', title: 'Introduction to Linguistics', layout: 'numbered',
    weeks: ['What is language? Properties of human language', 'Phonetics: articulation of sounds and IPA transcription practice',
      'Phonology: phonemes and allophones', 'Morphology: morphemes and word formation', 'Syntax: phrase structure',
      'Semantics: word and sentence meaning', 'Midterm examination', 'Pragmatics: speech acts and implicature',
      'Sociolinguistics: dialects and language variation', 'Language acquisition', 'Historical linguistics and language change'],
    outcomes: [
      ['CO1', 'Recall the symbols of the International Phonetic Alphabet.', 'WRONG_LEVEL'],
      ['CO2', 'Analyze the morphological structure of words.'],
      ['CO3', 'Draw phrase structure trees for English sentences.'],
      ['CO4', 'Explain how social factors shape language variation.'],
      ['CO5', 'Design computational models of machine translation.', 'NOT_COVERED']] },

  { id: 'sp35', subject: 'language', code: 'ENG221', title: 'Introduction to Literature', layout: 'clo',
    weeks: ['Introduction to literary genres', 'Elements of fiction: plot, character and setting', 'Point of view and narration',
      'Theme and symbolism', 'Short stories by Rabindranath Tagore', 'Short stories by Edgar Allan Poe', 'Midterm examination',
      'Introduction to poetry: imagery and figurative language', 'Poems by William Wordsworth', 'Drama: elements of tragedy',
      'Writing a literary analysis essay'],
    outcomes: [
      ['CLO1', 'Identify the elements of fiction in short stories.'],
      ['CLO2', 'Interpret theme and symbolism in literary texts.'],
      ['CLO3', 'Analyze imagery and figurative language in poems.'],
      ['CLO4', 'Evaluate film adaptations of novels.', 'NOT_COVERED'],
      ['CLO5', 'Write a literary analysis essay supported by textual evidence.']] },

  { id: 'sp36', subject: 'language', code: 'ENG315', title: 'Technical Report Writing', layout: 'markdown',
    weeks: ['Characteristics of technical writing', 'Audience and purpose analysis', 'Writing clear technical sentences',
      'Writing instructions and procedures', 'Technical descriptions of mechanisms and processes', 'Graphics, tables and figures',
      'Midterm examination', 'Writing laboratory reports', 'Writing project proposals', 'Formal technical reports',
      'Abstracts and executive summaries', 'Oral presentation of technical reports'],
    outcomes: [
      ['CO1', 'Understand the importance of technical writing.', 'NON_MEASURABLE'],
      ['CO2', 'Write clear instructions and procedures for technical audiences.'],
      ['CO3', 'Prepare formal technical reports with figures and tables.'],
      ['CO4', 'Write persuasive project proposals.'],
      ['CO5', 'Define the characteristics of technical writing.']] },

  { id: 'sp37', subject: 'computing', code: 'CSE341', title: 'Compiler Design', layout: 'diu',
    weeks: ['Phases of a compiler and the role of the lexical analyzer',
      'Lexical analysis: tokens, regular expressions and finite automata',
      'Syntax analysis: context-free grammars and parse trees', 'Top-down parsing: recursive descent and LL(1) parsers',
      'Bottom-up parsing: shift-reduce and LR parsers', 'Syntax-directed translation', 'Midterm examination',
      'Semantic analysis and type checking', 'Intermediate code generation: three-address code',
      'Run-time environments and storage allocation', 'Code optimization: basic blocks and data-flow analysis',
      'Target code generation and register allocation'],
    outcomes: [
      ['CO1', 'Construct lexical analyzers using regular expressions and finite automata.'],
      ['CO2', 'Build top-down and bottom-up parsers for context-free grammars.'],
      ['CO3', 'Generate intermediate code using syntax-directed translation.'],
      ['CO4', 'Apply code optimization techniques to basic blocks.']] },

  { id: 'sp38', subject: 'electronics', code: 'EEE341', title: 'Power Electronics', layout: 'markdown',
    weeks: ['Power semiconductor devices: power diodes, thyristors and power MOSFETs', 'Thyristor characteristics and firing circuits',
      'Single-phase controlled rectifiers', 'Three-phase controlled rectifiers', 'DC-DC converters: buck and boost converters',
      'Buck-boost converters and switching regulator design', 'Midterm examination', 'Single-phase inverters',
      'Three-phase inverters and PWM techniques', 'AC voltage controllers', 'Cycloconverters',
      'Lab: simulation of converters in MATLAB Simulink'],
    outcomes: [
      ['CO1', 'Explain the switching characteristics of power semiconductor devices.'],
      ['CO2', 'Analyze controlled rectifiers with resistive and inductive loads.'],
      ['CO3', 'Design DC-DC converters for a given output voltage.'],
      ['CO4', 'Evaluate PWM inverter performance using harmonic analysis.']] },

  { id: 'sp39', subject: 'mathematics', code: 'MAT315', title: 'Complex Variables', layout: 'inline',
    weeks: ['Complex numbers and the complex plane', 'Functions of a complex variable; limits and continuity',
      'Analytic functions and the Cauchy-Riemann equations', 'Elementary functions: exponential, logarithmic and trigonometric',
      'Complex integration and contour integrals', "Cauchy's integral theorem and formula", 'Midterm examination',
      'Taylor and Laurent series', 'Singularities and residues', 'Evaluation of real integrals using residues', 'Conformal mapping'],
    outcomes: [
      ['CO1', 'Determine whether a complex function is analytic using the Cauchy-Riemann equations.'],
      ['CO2', "Evaluate contour integrals using Cauchy's integral formula."],
      ['CO3', 'Expand functions in Taylor and Laurent series.'],
      ['CO4', 'Apply the residue theorem to evaluate real integrals.'],
      ['CO5', 'Solve partial differential equations using Fourier transforms.', 'NOT_COVERED']] },

  { id: 'sp40', subject: 'language', code: 'ENG102', title: 'Reading and Listening Skills', layout: 'clo',
    weeks: ['Reading strategies: skimming and scanning', 'Identifying main ideas and supporting details', 'Vocabulary in context',
      'Making inferences', 'Reading critically: fact and opinion', 'Midterm examination',
      'Listening for gist and specific information', 'Note-taking from lectures', 'Listening to academic talks',
      'Summarizing spoken and written texts', 'Extensive reading project'],
    outcomes: [
      ['CLO1', 'Apply skimming and scanning strategies to academic texts.'],
      ['CLO2', 'Distinguish fact from opinion in written arguments.'],
      ['CLO3', 'Take organized notes from academic lectures.'],
      ['CLO4', 'Summarize spoken and written texts accurately.']] },
];

// ── Normalise the compact definitions ──────────────────────────────────────────
function expand(p) {
  let n = 1;
  const weeks = p.weeks.map((w) => {
    const o = typeof w === 'string' ? { t: w } : w;
    const span = o.span || 1;
    const label = span > 1 ? `Weeks ${n}-${n + span - 1}` : `Week ${n}`;
    n += span;
    return { week: label, topics: o.t, wrap: o.wrap || 0 };
  });
  const outcomes = p.outcomes.map(([code, text, ...labels]) => ({
    code, text,
    gaps: labels.filter(l => !l.startsWith('?')),
    ambiguous: labels.filter(l => l.startsWith('?')).map(l => l.slice(1)),
  }));
  return { ...p, weeks, outcomes };
}

// ── Raw-text layouts ───────────────────────────────────────────────────────────
const METHODS = ['Lecture, Discussion', 'Lecture, Problem Solving', 'Demonstration, Lab Practice', 'Brainstorming, Group Work', 'Lecture, Q/A'];
const ASSESS = ['Quiz', 'Assignment', 'Class Test', '—', 'Presentation', 'Lab Report'];
const isExam = (t) => /^midterm/i.test(t);
const coFor = (p, i) => p.outcomes[Math.min(p.outcomes.length - 1, Math.floor(i * p.outcomes.length / p.weeks.length))].code;
const rationale = (p) => `This course develops the knowledge and skills of ${p.title.toLowerCase()} required for further study and professional practice.`;

function wrapLine(s, at) {
  if (!at || s.length <= at) return [s];
  const cut = s.lastIndexOf(' ', at);
  return cut > 0 ? [s.slice(0, cut), s.slice(cut + 1)] : [s];
}

function renderInline(p) {
  const L = [`${p.code} ${p.title}`, 'Credit Hours: 3.0 | Contact Hours: 3 per week', 'Prerequisite: None', '',
    `Course Rationale: ${rationale(p)}`, '', 'Course Outcomes:'];
  for (const o of p.outcomes) L.push(`${o.code}: ${o.text}`);
  L.push('', 'Course Content (Weekly Plan)');
  for (const w of p.weeks) L.push(...wrapLine(`${w.week}: ${w.topics}`, w.wrap ? w.wrap + w.week.length + 2 : 0));
  L.push('', 'Assessment: Class tests 15%, Assignment 10%, Midterm 25%, Final examination 40%, Attendance 10%',
    `Textbook: ${p.title}, latest edition, recommended by the department.`);
  return L.join('\n');
}

function renderDiu(p) {
  // mammoth.extractRawText: one paragraph per line, paragraphs separated by an empty line.
  const P = ['Daffodil International University', 'Course Profile', `Course Code: ${p.code}`, `Course Title: ${p.title}`,
    'Credit: 3.0', 'Course Rationale', rationale(p), 'Course Outcomes (COs)', 'CO', 'Description', 'Mapped PO'];
  p.outcomes.forEach((o, i) => P.push(o.code, o.text, `PO${(i % 3) + 1}`));
  P.push('Mapping of Course Outcomes with Program Outcomes', 'PO1', 'PO2', 'PO3');
  P.push('PART B: Course Content, Teaching-Learning Strategy and Assessment Strategy',
    'Topics', 'Week', 'Teaching-Learning Strategy', 'Mapped CO', 'Assessment');
  p.weeks.forEach((w, i) => {
    if (isExam(w.topics)) { P.push(w.topics, w.week.replace(/^Weeks /, 'Week '), '—', '—', 'Midterm'); return; }
    for (const part of w.topics.split(/;\s*/)) P.push(part.charAt(0).toUpperCase() + part.slice(1));
    P.push(w.week.replace(/^Weeks /, 'Week '), METHODS[i % METHODS.length], coFor(p, i), ASSESS[i % ASSESS.length]);
  });
  P.push('Textbooks', `${p.title}, latest edition.`);
  return P.join('\n\n');
}

function renderMarkdown(p) {
  const L = [`# ${p.code} ${p.title}`, '', '| Course Code | ' + p.code + ' |', '|---|---|', `| Course Title | ${p.title} |`,
    '| Credit Hours | 3.0 |', '', '## Course Rationale', '', rationale(p), '', '## Course Outcomes (COs)', '',
    '| CO | Course Outcome Statement | Mapped PO |', '|---|---|---|'];
  p.outcomes.forEach((o, i) => L.push(`| ${o.code} | ${o.text} | PO${(i % 3) + 1} |`));
  L.push('', '## Course Content', '', '| Week | Topics | Teaching Strategy | Mapped CO | Assessment |', '|---|---|---|---|---|');
  p.weeks.forEach((w, i) => L.push(isExam(w.topics)
    ? `| ${w.week} | ${w.topics} | — | — | Midterm |`
    : `| ${w.week} | ${w.topics} | ${METHODS[i % METHODS.length]} | ${coFor(p, i)} | ${ASSESS[i % ASSESS.length]} |`));
  L.push('', '## Textbooks', '', `- ${p.title}, latest edition.`);
  return L.join('\n');
}

function renderClo(p) {
  const L = [`${p.code}: ${p.title}`, 'Department course profile, Spring 2026', '', 'Course Learning Outcomes (CLOs)',
    'On successful completion of the course, students will be able to:'];
  for (const o of p.outcomes) L.push(o.code, o.text);
  L.push('', 'Assessment Strategy', 'Quizzes, assignments, a midterm and a final examination.', '', 'PART B Course Content');
  for (const w of p.weeks) L.push(`${w.week} - ${w.topics}`);
  L.push('', 'Reference Books', `${p.title}, latest edition.`);
  return L.join('\n');
}

function renderNumbered(p) {
  const L = [`${p.title} (${p.code})`, 'Course Syllabus, Spring 2026', '', 'Course Outcomes:',
    'Upon successful completion of this course, students will be able to:'];
  p.outcomes.forEach((o, i) => L.push(`${i + 1}. ${o.text}`));
  L.push('', 'Weekly Schedule');
  for (const w of p.weeks) {
    const [first, ...rest] = w.topics.split(/;\s*/);
    L.push(w.week, first);
    for (const r of rest) L.push(`• ${r}`);
  }
  L.push('', 'Grading Policy', 'Quizzes 20%, Midterm 30%, Final 50%.');
  return L.join('\n');
}

const RENDER = { inline: renderInline, diu: renderDiu, markdown: renderMarkdown, clo: renderClo, numbered: renderNumbered };

// ── Split (same algorithm as eval/lib/split.js, own seed, frozen in the JSON) ─────────────
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeSplit(ids) {
  const rnd = mulberry32(SEED);
  const sorted = [...ids].sort();
  for (let i = sorted.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
  }
  const nDev = Math.round(sorted.length * 0.7);
  return { dev: sorted.slice(0, nDev).sort(), test: sorted.slice(nDev).sort() };
}

const profiles = PROFILES.map(expand).map(p => ({
  id: p.id, subject: p.subject, course: `${p.code} ${p.title}`, layout: p.layout,
  outcomes: p.outcomes,
  weeks: p.weeks.map(({ week, topics }) => ({ week, topics })),
  manual: {
    cosText: p.outcomes.map(o => `${o.code}: ${o.text}`).join('\n'),
    weeksText: p.weeks.map(w => `${w.week}: ${w.topics}`).join('\n'),
  },
  raw: RENDER[p.layout](p),
}));

const count = (t) => profiles.reduce((n, p) => n + p.outcomes.filter(o => o.gaps.includes(t)).length, 0);
const out = {
  description: 'Invented course profiles with labelled Syllabus Doctor gaps. Generated by gen-syllabus-profiles.js; edit that file, not this one.',
  labels: { NOT_COVERED: count('NOT_COVERED'), NON_MEASURABLE: count('NON_MEASURABLE'), WRONG_LEVEL: count('WRONG_LEVEL'),
    outcomes: profiles.reduce((n, p) => n + p.outcomes.length, 0), profiles: profiles.length },
  split: { seed: SEED, ...makeSplit(profiles.map(p => p.id)) },
  profiles,
};
fs.writeFileSync(path.join(__dirname, 'syllabus-profiles.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`wrote ${profiles.length} profiles, ${out.labels.outcomes} outcomes; gaps: NOT_COVERED ${out.labels.NOT_COVERED}, ` +
  `NON_MEASURABLE ${out.labels.NON_MEASURABLE}, WRONG_LEVEL ${out.labels.WRONG_LEVEL}; dev ${out.split.dev.length} / test ${out.split.test.length}`);
