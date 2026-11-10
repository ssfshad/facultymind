const queries = require('./shadsync-queries');

function calculateCourseAttainment(db, courseId) {
  const data = queries.getCourseData(db, courseId);
  const { meta, clos, cos, pos, coCloMap, coPoMap, students, marks } = data;
  
  const threshold = meta.threshold || 60; // default 60%
  
  // 1. CLO Attainment
  // Formula: For each student, Student_Score / Max_Score * 100 for the specific assessments mapped to CLO
  const cloAttainment = {}; // clo.code -> { avg: %, below_count, students_below: [{id, %}] }
  
  clos.forEach(clo => {
    const map = meta.clo_map[clo.code];
    if(!map) return;
    
    let totalMaxMarks = 0;
    for(const [asmnt, weight] of Object.entries(map)) {
       totalMaxMarks += (meta.max_marks[asmnt] || 0) * weight;
    }
    if(!(totalMaxMarks > 0)) return; // CLO mapped to no scored assessment: no data
    
    let sumAttainments = 0;
    const belowList = [];
    
    marks.forEach(markRow => {
      let studentSum = 0;
      for(const [asmnt, weight] of Object.entries(map)) {
         studentSum += (markRow[asmnt] || 0) * weight;
      }
      
      const pct = (studentSum / totalMaxMarks) * 100;
      sumAttainments += pct;
      
      if(pct < threshold) {
         const st = students.find(s => s.id === markRow.student_id);
         belowList.push({ name: st ? st.realName : 'Unknown', pct: Number(pct.toFixed(1)) });
      }
    });
    
    // Average over students who have a marks row (SH2: enrolled-but-ungraded students don't count)
    const graded = marks.length;
    const avg = graded > 0 ? (sumAttainments / graded) : 0;
    belowList.sort((a,b) => a.pct - b.pct); // Lowest marks first
    
    cloAttainment[clo.code] = {
      avg: Number(avg.toFixed(1)),
      below_count: belowList.length,
      below_threshold: graded > 0 && (belowList.length / graded) > 0.4, // Failed if >40% students are below 60%
      students_below: belowList
    };
  });
  
  // 2. CO Attainment
  const coAttainment = {}; // co.code -> { avg: %, below_threshold: bool }
  cos.forEach(co => {
    const mappings = coCloMap.filter(m => m.co_id === co.id);
    let coSum = 0;
    let totalWeight = 0;
    mappings.forEach(m => {
       const cloCode = clos.find(c => c.id === m.clo_id)?.code;
       if(cloCode && cloAttainment[cloCode]) {
          coSum += cloAttainment[cloCode].avg * m.weight;
          totalWeight += m.weight;
       }
    });
    
    // No mapped CLO with data → null ("no data"), never a fake 0%
    const avg = totalWeight > 0 ? (coSum / totalWeight) : null;
    coAttainment[co.code] = {
      avg: avg === null ? null : Number(avg.toFixed(1)),
      below_threshold: avg !== null && avg < threshold
    };
  });
  
  // 3. PO Attainment 
  const poAttainment = {}; // po.code -> { avg: %, below_threshold: bool }
  pos.forEach(po => {
    const mappings = coPoMap.filter(m => m.po_id === po.id);
    if(mappings.length === 0) return;
    
    let poSum = 0;
    let totalWeight = 0;
    mappings.forEach(m => {
       const coCode = cos.find(c => c.id === m.co_id)?.code;
       if(coCode && coAttainment[coCode] && coAttainment[coCode].avg !== null) {
          poSum += coAttainment[coCode].avg * m.weight;
          totalWeight += m.weight;
       }
    });
    
    const avg = totalWeight > 0 ? (poSum / totalWeight) : null;
    poAttainment[po.code] = {
      avg: avg === null ? null : Number(avg.toFixed(1)),
      below_threshold: avg !== null && avg < threshold
    };
  });

  return { clo: cloAttainment, co: coAttainment, po: poAttainment };
}

module.exports = {
  calculateCourseAttainment
};
