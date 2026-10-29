const { extractWeeklyTopics } = require('./src/modules/blooms/syllabus-mapper');

const rawSyllabus = `
Overview of digital system, numbering system, different numbering system conversion method.
TS 1, TS 2
Week 1
Introduction to basic gates, universal gates and their characteristics.
TS 1, TS 2
Week 2
Compound logic gates with logic diagram, truth table and their characteristics, Universality of universal gate.
Week 3
Design different types of SOP functions using hardware and also falsetad Software.
Week 3
Online/ Onsite, Discussion using interactive contents e.g. voice over PPT, video, H5P; TS 1, TS 2
Week 4
Design different types of POS functions using hardware and also falsetad Software.
Week 4
Class Test# 1: Either online or onsite based on Wk1-Wk4 discussion.
Week 5
Using hardware iCs and flastad software.
Week 5
`;

const weeks = extractWeeklyTopics(rawSyllabus);
console.log(JSON.stringify(weeks, null, 2));
