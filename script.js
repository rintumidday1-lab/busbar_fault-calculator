/**
 * ============================================================
 * BUSBAR FAULT LEVEL CALCULATOR — IEC 60909
 * script.js — Calculation Engine + UI Controller
 * ============================================================
 *
 * IEC 60909:2016 Short-Circuit Currents in Three-Phase AC Systems
 * Equations implemented:
 *   Isc_tr    = (S_tr / (√3 × V)) / (Zk / 100)         [Transformer contribution]
 *   Isc_gen   = (S_gen / (√3 × V)) / X''d               [Generator subtransient]
 *   Isc_motor = k × I_motor_rated                        [Motor back-fed contribution]
 *   Isc_total = Isc_tr + Isc_gen + Isc_motor             [Total 3-phase fault current]
 *   S_fault   = √3 × V × Isc_total                      [Fault level MVA]
 *   Ipeak     = κ × √2 × Isc_total   (κ ≈ 1.8, so 2.55) [IEC peak factor]
 * ============================================================
 */

'use strict';

/* ── DOM REFS ─────────────────────────────────────────────── */
const $ = id => document.getElementById(id);

// System
const sel_voltage   = $('voltage');
const sel_frequency = $('frequency');
const sel_mode      = $('mode');

// Transformer
const inp_trRating    = $('trRating');
const inp_trImpedance = $('trImpedance');
const inp_srcFaultLvl = $('srcFaultLevel');

// Generator
const chk_genEnable = $('genEnable');
const inp_genRating = $('genRating');
const inp_genXd     = $('genXd');
const div_genInputs = $('genInputs');

// Motor
const chk_motorEnable = $('motorEnable');
const inp_totalLoad   = $('totalLoad');
const inp_motorPct    = $('motorPct');
const inp_motorPf     = $('motorPf');
const inp_motorK      = $('motorK');
const div_motorInputs = $('motorInputs');

// Cable
const chk_cableEnable = $('cableEnable');
const inp_cableLen    = $('cableLen');
const inp_cableR      = $('cableR');
const inp_cableX      = $('cableX');
const div_cableInputs = $('cableInputs');

// Buttons
const btn_calc  = $('calcBtn');
const btn_reset = $('resetBtn');
const btn_pdf   = $('pdfBtn');
const btn_theme = $('themeToggle');

// Status
const statusDot  = $('statusDot');
const statusText = $('statusText');

// Results
const resultsSection = $('resultsSection');
const resultsMeta    = $('resultsMeta');
const kpiTotalI      = $('kpiTotalI');
const kpiFaultMVA    = $('kpiFaultMVA');
const kpiPeak        = $('kpiPeak');
const kpiIrated      = $('kpiIrated');
const breakdownTable = $('breakdownTable');
const equationGrid   = $('equationGrid');

// Tooltip
const tooltipBox = $('tooltipBox');

/* ── STATE ────────────────────────────────────────────────── */
let chartInstance = null;
let lastResults   = null;

/* ═══════════════════════════════════════════════════════════
   THEME TOGGLE
   ═══════════════════════════════════════════════════════════ */
function initTheme() {
  const saved = localStorage.getItem('bfc-theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcon(saved);
}

function toggleTheme() {
  const curr = document.documentElement.getAttribute('data-theme');
  const next = curr === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('bfc-theme', next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  $('iconMoon').style.display = theme === 'dark'  ? 'block' : 'none';
  $('iconSun').style.display  = theme === 'light' ? 'block' : 'none';
}

btn_theme.addEventListener('click', toggleTheme);

/* ═══════════════════════════════════════════════════════════
   TOGGLE HANDLERS
   ═══════════════════════════════════════════════════════════ */
function setupToggle(chk, container) {
  const update = () => {
    container.classList.toggle('section-disabled', !chk.checked);
  };
  chk.addEventListener('change', update);
  update();
}

setupToggle(chk_genEnable,   div_genInputs);
setupToggle(chk_motorEnable, div_motorInputs);

chk_cableEnable.addEventListener('change', () => {
  div_cableInputs.style.display = chk_cableEnable.checked ? 'grid' : 'none';
});

/* ── Mode-based visibility ── */
sel_mode.addEventListener('change', updateModeUI);

function updateModeUI() {
  const mode = sel_mode.value;
  const genCard = $('secGenerator');

  if (mode === 'grid') {
    genCard.classList.add('section-disabled');
    chk_genEnable.checked = false;
    div_genInputs.classList.add('section-disabled');
  } else {
    genCard.classList.remove('section-disabled');
    chk_genEnable.checked = true;
    div_genInputs.classList.remove('section-disabled');
  }
}

/* ═══════════════════════════════════════════════════════════
   TOOLTIP ENGINE
   ═══════════════════════════════════════════════════════════ */
document.querySelectorAll('.tooltip-trigger').forEach(el => {
  const show = (e) => {
    tooltipBox.textContent = el.dataset.tip;
    tooltipBox.classList.add('visible');
    positionTooltip(e);
  };
  const hide = () => tooltipBox.classList.remove('visible');
  const move = (e) => positionTooltip(e);

  el.addEventListener('mouseenter', show);
  el.addEventListener('mousemove',  move);
  el.addEventListener('mouseleave', hide);
  el.addEventListener('focus',      show);
  el.addEventListener('blur',       hide);
});

function positionTooltip(e) {
  const pad = 14;
  let x = e.clientX + pad;
  let y = e.clientY - tooltipBox.offsetHeight / 2;

  if (x + tooltipBox.offsetWidth > window.innerWidth - 10) {
    x = e.clientX - tooltipBox.offsetWidth - pad;
  }
  y = Math.max(10, Math.min(y, window.innerHeight - tooltipBox.offsetHeight - 10));

  tooltipBox.style.left = x + 'px';
  tooltipBox.style.top  = y + 'px';
}

/* ═══════════════════════════════════════════════════════════
   VALIDATION
   ═══════════════════════════════════════════════════════════ */
const validators = {
  trRating:    { min: 1, max: 1e7,  msg: 'Must be > 0 kVA' },
  trImpedance: { min: 0.1, max: 20, msg: 'Typical range: 0.1–20%' },
  genRating:   { min: 1, max: 1e7,  msg: 'Must be > 0 kVA' },
  genXd:       { min: 0.05, max: 0.6, msg: 'Typical: 0.10–0.50 pu' },
  totalLoad:   { min: 1, max: 1e6,  msg: 'Must be > 0 kW' },
  motorPct:    { min: 0, max: 100,  msg: 'Must be 0–100%' },
  motorPf:     { min: 0.5, max: 1,  msg: 'Must be 0.50–1.00' },
};

function validateField(id, value) {
  const v = validators[id];
  if (!v) return true;
  const errEl = $('err-' + id);
  if (!errEl) return true;

  const input = $(id);
  if (value === '' || isNaN(value)) {
    showError(errEl, input, 'Required field');
    return false;
  }
  if (value < v.min || value > v.max) {
    showError(errEl, input, v.msg);
    return false;
  }
  clearError(errEl, input);
  return true;
}

function showError(errEl, inputEl, msg) {
  errEl.textContent = msg;
  inputEl.classList.add('invalid');
}
function clearError(errEl, inputEl) {
  errEl.textContent = '';
  inputEl.classList.remove('invalid');
}

function validateAll() {
  let ok = true;
  ok = validateField('trRating',    parseFloat(inp_trRating.value))    && ok;
  ok = validateField('trImpedance', parseFloat(inp_trImpedance.value)) && ok;

  if (chk_genEnable.checked && sel_mode.value !== 'grid') {
    ok = validateField('genRating', parseFloat(inp_genRating.value)) && ok;
    ok = validateField('genXd',     parseFloat(inp_genXd.value))     && ok;
  }

  if (chk_motorEnable.checked) {
    ok = validateField('totalLoad', parseFloat(inp_totalLoad.value)) && ok;
    ok = validateField('motorPct',  parseFloat(inp_motorPct.value))  && ok;
    ok = validateField('motorPf',   parseFloat(inp_motorPf.value))   && ok;
  }
  return ok;
}

/* ═══════════════════════════════════════════════════════════
   CALCULATION ENGINE  (IEC 60909)
   ═══════════════════════════════════════════════════════════ */

/**
 * @returns {object} Full calculation results
 */
function runCalculations() {
  const V     = parseFloat(sel_voltage.value);     // V (line-to-line)
  const mode  = sel_mode.value;
  const Vbase = V;                                  // base voltage

  // ── Constants ──
  const SQRT3 = Math.sqrt(3);
  const C_MAX = 1.1;   // IEC 60909 voltage factor c for LV (<1kV) or MV (≤35kV)

  // ── Transformer ──
  const S_tr_kVA = parseFloat(inp_trRating.value);
  const S_tr_VA  = S_tr_kVA * 1000;
  const Uk       = parseFloat(inp_trImpedance.value) / 100;  // per unit
  const S_src_MVA = parseFloat(inp_srcFaultLvl.value) || 0;  // 0 = infinite bus

  // Transformer rated current (LV side)
  const I_tr_rated = S_tr_VA / (SQRT3 * Vbase);

  // Transformer impedance in ohms (referred to LV)
  const Z_tr = (Uk * Vbase * Vbase) / (S_tr_VA);

  // If source fault level given, include source impedance (series addition)
  let Z_source = 0;
  if (S_src_MVA > 0) {
    Z_source = (Vbase * Vbase) / (S_src_MVA * 1e6);
  }

  // Cable impedance
  let Z_cable = 0;
  let cableR_total = 0, cableX_total = 0;
  if (chk_cableEnable.checked) {
    const len = parseFloat(inp_cableLen.value) || 0;  // metres
    const R_km = parseFloat(inp_cableR.value) || 0;   // Ω/km
    const X_km = parseFloat(inp_cableX.value) || 0;   // Ω/km
    cableR_total = R_km * (len / 1000);
    cableX_total = X_km * (len / 1000);
    Z_cable = Math.sqrt(cableR_total ** 2 + cableX_total ** 2);
  }

  // Total transformer-side impedance
  const Z_total_tr = Z_tr + Z_source + Z_cable;

  // Transformer fault current contribution (IEC 60909 Eq. 3)
  let Isc_tr = 0;
  if (mode === 'grid' || mode === 'both') {
    Isc_tr = (C_MAX * Vbase) / (SQRT3 * Z_total_tr);
  }

  // ── Generator (Subtransient) ──
  let Isc_gen = 0;
  let I_gen_rated = 0;
  if ((mode === 'dg' || mode === 'both') && chk_genEnable.checked) {
    const S_gen_VA = parseFloat(inp_genRating.value) * 1000;
    const Xd_pu    = parseFloat(inp_genXd.value);
    I_gen_rated    = S_gen_VA / (SQRT3 * Vbase);
    // Isc_gen = rated × (1/X''d) — IEC 60909 §4.2
    Isc_gen = I_gen_rated / Xd_pu;
  }

  // ── Motor Contribution ──
  let Isc_motor = 0;
  let I_motor_rated = 0;
  if (chk_motorEnable.checked) {
    const P_total_kW = parseFloat(inp_totalLoad.value);
    const motorPct   = parseFloat(inp_motorPct.value) / 100;
    const pf         = parseFloat(inp_motorPf.value);
    const k          = parseFloat(inp_motorK.value);
    const eta        = 0.93;  // assumed motor efficiency

    const P_motor_W   = P_total_kW * 1000 * motorPct;
    I_motor_rated      = P_motor_W / (SQRT3 * Vbase * pf * eta);
    // Motor back-feed: Isc_motor = k × I_motor_rated  (IEC 60909 §4.3)
    Isc_motor = k * I_motor_rated;
  }

  // ── Totals ──
  const Isc_total = Isc_tr + Isc_gen + Isc_motor;    // A rms

  // Fault level: S = √3 × V × Isc
  const S_fault_VA  = SQRT3 * Vbase * Isc_total;
  const S_fault_MVA = S_fault_VA / 1e6;

  // Peak current: Ipeak = κ × √2 × Isc  (κ = 1.8 per IEC 60909, so factor = 1.8×√2 ≈ 2.546 ≈ 2.55)
  const kappa   = 1.8;
  const Ipeak   = kappa * Math.sqrt(2) * Isc_total;

  // Rated current for full load (for reference)
  const S_total = S_tr_kVA * 1000;
  const I_rated_full = S_total / (SQRT3 * Vbase);

  // Impedance ratio Z/V²
  const Z_pu_total = Z_total_tr / (Vbase * Vbase / (S_tr_VA));

  return {
    // Input echo
    V_kV:      (Vbase / 1000).toFixed(3),
    mode,
    S_tr_kVA,
    Uk_pct:    (Uk * 100).toFixed(2),
    Xd_pu:     chk_genEnable.checked ? parseFloat(inp_genXd.value) : null,
    S_gen_kVA: chk_genEnable.checked && mode !== 'grid' ? parseFloat(inp_genRating.value) : 0,

    // Intermediate
    Z_tr:       Z_tr.toFixed(6),
    Z_source:   Z_source.toFixed(6),
    Z_cable:    Z_cable.toFixed(6),
    Z_total_tr: Z_total_tr.toFixed(6),
    I_tr_rated: I_tr_rated.toFixed(2),
    I_gen_rated: I_gen_rated.toFixed(2),
    I_motor_rated: I_motor_rated.toFixed(2),

    // Main results (in kA)
    Isc_tr:    Isc_tr    / 1000,
    Isc_gen:   Isc_gen   / 1000,
    Isc_motor: Isc_motor / 1000,
    Isc_total: Isc_total / 1000,
    S_fault_MVA,
    Ipeak:     Ipeak / 1000,
    I_rated:   I_rated_full,
    kappa,

    // Percentages
    pct_tr:    Isc_total > 0 ? (Isc_tr    / Isc_total * 100) : 0,
    pct_gen:   Isc_total > 0 ? (Isc_gen   / Isc_total * 100) : 0,
    pct_motor: Isc_total > 0 ? (Isc_motor / Isc_total * 100) : 0,
  };
}

/* ═══════════════════════════════════════════════════════════
   RENDER RESULTS
   ═══════════════════════════════════════════════════════════ */
function renderResults(r) {
  // Status
  setStatus('ready', `Analysis complete — ${new Date().toLocaleString()} | Mode: ${r.mode.toUpperCase()}`);
  resultsMeta.textContent = `Calculated ${new Date().toLocaleString()} · IEC 60909 · V = ${r.V_kV} kV · Mode: ${r.mode.toUpperCase()}`;

  // KPI
  kpiTotalI.textContent  = r.Isc_total.toFixed(3);
  kpiFaultMVA.textContent = r.S_fault_MVA.toFixed(2);
  kpiPeak.textContent    = r.Ipeak.toFixed(3);
  kpiIrated.textContent  = r.I_rated.toFixed(0);

  // Breakdown
  buildBreakdown(r);

  // Chart
  buildChart(r);

  // Equations
  buildEquations(r);

  // Show results
  resultsSection.className = 'results-visible';
  setTimeout(() => resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
}

function buildBreakdown(r) {
  const sources = [
    { name: 'Transformer',    val: r.Isc_tr,    pct: r.pct_tr,    color: '#2196f3' },
    { name: 'Generator / DG', val: r.Isc_gen,   pct: r.pct_gen,   color: '#ff9800' },
    { name: 'Motor Back-feed',val: r.Isc_motor,  pct: r.pct_motor, color: '#f44336' },
  ];

  breakdownTable.innerHTML = '';

  sources.forEach(s => {
    const row = document.createElement('div');
    row.className = 'breakdown-row';
    row.innerHTML = `
      <div class="bd-color" style="background:${s.color};box-shadow:0 0 6px ${s.color}55"></div>
      <div class="bd-source">${s.name}</div>
      <div class="bd-bar-wrap">
        <div class="bd-bar" style="width:${s.pct.toFixed(1)}%;background:${s.color}"></div>
      </div>
      <div class="bd-pct">${s.pct.toFixed(1)}%</div>
      <div class="bd-value">${s.val.toFixed(3)} kA</div>
    `;
    breakdownTable.appendChild(row);
  });

  // Total row
  const total = document.createElement('div');
  total.className = 'breakdown-row bd-total';
  total.innerHTML = `
    <div class="bd-color" style="background:#4caf50;box-shadow:0 0 6px #4caf5055"></div>
    <div class="bd-source">TOTAL (Isc)</div>
    <div class="bd-bar-wrap">
      <div class="bd-bar" style="width:100%;background:linear-gradient(90deg,#2196f3,#4caf50)"></div>
    </div>
    <div class="bd-pct">100%</div>
    <div class="bd-value">${r.Isc_total.toFixed(3)} kA</div>
  `;
  breakdownTable.appendChild(total);
}

function buildChart(r) {
  const ctx = $('contribChart').getContext('2d');
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const textColor = isDark ? '#8b97ab' : '#4a5568';

  const data = [r.pct_tr, r.pct_gen, r.pct_motor].map(v => parseFloat(v.toFixed(2)));
  const labels = ['Transformer', 'Generator / DG', 'Motor Back-feed'];
  const colors = ['#2196f3', '#ff9800', '#f44336'];

  if (chartInstance) chartInstance.destroy();

  chartInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: colors.map(c => c + 'cc'),
        borderColor: colors,
        borderWidth: 2,
        hoverOffset: 10,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      cutout: '62%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            color: textColor,
            font: { family: "'Share Tech Mono', monospace", size: 11 },
            padding: 16,
            usePointStyle: true,
            pointStyleWidth: 10,
          }
        },
        tooltip: {
          callbacks: {
            label: ctx => ` ${ctx.label}: ${ctx.parsed.toFixed(1)}%`
          },
          backgroundColor: isDark ? '#1c2230' : '#fff',
          borderColor: '#2196f3',
          borderWidth: 1,
          titleColor: textColor,
          bodyColor: textColor,
          titleFont: { family: "'Share Tech Mono', monospace" },
          bodyFont:  { family: "'Share Tech Mono', monospace" },
        }
      },
      animation: { animateRotate: true, duration: 800 }
    }
  });
}

function buildEquations(r) {
  const V = parseFloat(sel_voltage.value);
  const blocks = [
    {
      title: 'Transformer Impedance',
      formula: 'Z_tr = (Uk% / 100) × V² / S_tr',
      result: `Uk = ${r.Uk_pct}% | Z_tr = <strong>${r.Z_tr} Ω</strong>`,
    },
    {
      title: 'Source Impedance',
      formula: 'Z_src = V² / S_fault_src',
      result: parseFloat(inp_srcFaultLvl.value) > 0
        ? `S_src = ${inp_srcFaultLvl.value} MVA | Z_src = <strong>${r.Z_source} Ω</strong>`
        : 'S_src = ∞ → Z_src = <strong>0 Ω</strong> (infinite bus)',
    },
    {
      title: 'Cable Impedance',
      formula: 'Z_cable = √(R_total² + X_total²)',
      result: chk_cableEnable.checked
        ? `Z_cable = <strong>${r.Z_cable} Ω</strong>`
        : 'Cable not included → Z_cable = <strong>0 Ω</strong>',
    },
    {
      title: 'Transformer Fault Current',
      formula: 'Isc_tr = (c × V) / (√3 × Z_total)',
      result: `c = 1.1 | Z_total = ${r.Z_total_tr} Ω → Isc_tr = <strong>${r.Isc_tr.toFixed(3)} kA</strong>`,
    },
    {
      title: 'Generator Subtransient',
      formula: 'Isc_gen = I_gen_rated / X&quot;d',
      result: chk_genEnable.checked && sel_mode.value !== 'grid'
        ? `I_gen_rated = ${r.I_gen_rated} A | X"d = ${r.Xd_pu} → Isc_gen = <strong>${r.Isc_gen.toFixed(3)} kA</strong>`
        : 'Generator not enabled → Isc_gen = <strong>0 kA</strong>',
    },
    {
      title: 'Motor Back-Feed',
      formula: 'Isc_motor = k × I_motor_rated',
      result: chk_motorEnable.checked
        ? `I_motor_rated = ${r.I_motor_rated} A | k = ${inp_motorK.value} → Isc_motor = <strong>${r.Isc_motor.toFixed(3)} kA</strong>`
        : 'Motors not included → Isc_motor = <strong>0 kA</strong>',
    },
    {
      title: 'Total Fault Current',
      formula: 'Isc = Isc_tr + Isc_gen + Isc_motor',
      result: `<strong>${r.Isc_tr.toFixed(3)} + ${r.Isc_gen.toFixed(3)} + ${r.Isc_motor.toFixed(3)} = ${r.Isc_total.toFixed(3)} kA</strong>`,
    },
    {
      title: 'Fault Level',
      formula: 'S_fault = √3 × V × Isc',
      result: `√3 × ${V} × ${(r.Isc_total * 1000).toFixed(1)} = <strong>${r.S_fault_MVA.toFixed(3)} MVA</strong>`,
    },
    {
      title: 'Peak Short-Circuit Current',
      formula: 'Ipeak = κ × √2 × Isc  (κ = 1.8)',
      result: `1.8 × 1.414 × ${r.Isc_total.toFixed(3)} = <strong>${r.Ipeak.toFixed(3)} kA</strong>`,
    },
  ];

  equationGrid.innerHTML = blocks.map(b => `
    <div class="eq-block">
      <div class="eq-title">${b.title}</div>
      <div class="eq-formula">${b.formula}</div>
      <div class="eq-result">${b.result}</div>
    </div>
  `).join('');
}

/* ═══════════════════════════════════════════════════════════
   STATUS HELPER
   ═══════════════════════════════════════════════════════════ */
function setStatus(state, msg) {
  statusDot.className = 'status-dot ' + state;
  statusText.textContent = msg;
}

/* ═══════════════════════════════════════════════════════════
   CALCULATE BUTTON
   ═══════════════════════════════════════════════════════════ */
btn_calc.addEventListener('click', () => {
  setStatus('calc', 'Running IEC 60909 analysis...');
  btn_calc.parentElement.classList.add('calculating');

  // Short delay for UI feedback
  setTimeout(() => {
    btn_calc.parentElement.classList.remove('calculating');

    if (!validateAll()) {
      setStatus('error', 'Validation failed — correct highlighted fields and retry');
      return;
    }

    try {
      const results = runCalculations();
      lastResults = results;
      renderResults(results);
    } catch (err) {
      setStatus('error', 'Calculation error: ' + err.message);
      console.error(err);
    }
  }, 300);
});

/* ═══════════════════════════════════════════════════════════
   RESET
   ═══════════════════════════════════════════════════════════ */
btn_reset.addEventListener('click', () => {
  // System
  sel_voltage.value   = '11000';
  sel_frequency.value = '50';
  sel_mode.value      = 'both';

  // Transformer
  inp_trRating.value    = '1000';
  inp_trImpedance.value = '5';
  inp_srcFaultLvl.value = '0';

  // Generator
  chk_genEnable.checked = true;
  inp_genRating.value   = '500';
  inp_genXd.value       = '0.2';
  div_genInputs.classList.remove('section-disabled');

  // Motor
  chk_motorEnable.checked = true;
  inp_totalLoad.value   = '600';
  inp_motorPct.value    = '70';
  inp_motorPf.value     = '0.85';
  inp_motorK.value      = '4';
  div_motorInputs.classList.remove('section-disabled');

  // Cable
  chk_cableEnable.checked = false;
  div_cableInputs.style.display = 'none';
  inp_cableLen.value = '50';
  inp_cableR.value   = '0.387';
  inp_cableX.value   = '0.085';

  // Clear errors
  document.querySelectorAll('.field-error').forEach(e => e.textContent = '');
  document.querySelectorAll('.invalid').forEach(e => e.classList.remove('invalid'));

  // Hide results
  resultsSection.className = 'results-hidden';
  lastResults = null;

  updateModeUI();
  setStatus('', 'Form reset — enter parameters and click Calculate');
});

/* ═══════════════════════════════════════════════════════════
   PDF EXPORT
   ═══════════════════════════════════════════════════════════ */
btn_pdf.addEventListener('click', async () => {
  if (!lastResults) return;
  setStatus('calc', 'Generating PDF report...');

  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const r = lastResults;
    const W = 210, M = 18;
    let y = 20;

    // ── Helpers ──
    const lh = (n = 1) => { y += n * 6; };
    const line = (x1, y1, x2, y2, color = [50, 80, 120]) => {
      doc.setDrawColor(...color);
      doc.line(x1, y1, x2, y2);
    };
    const rect = (x, _y, w, h, fill, stroke) => {
      if (fill)   { doc.setFillColor(...fill);   }
      if (stroke) { doc.setDrawColor(...stroke); }
      doc.rect(x, _y, w, h, fill && stroke ? 'FD' : fill ? 'F' : 'D');
    };

    // ── Header banner ──
    rect(0, 0, 210, 28, [13, 22, 38]);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('BUSBAR FAULT CALCULATION REPORT', M, 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 160, 220);
    doc.text('IEC 60909:2016 — Short-Circuit Currents in Three-Phase AC Systems', M, 19);
    doc.text(`Generated: ${new Date().toLocaleString()}`, M, 24);

    // Right logo text
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(33, 150, 243);
    doc.text('PROFESSIONAL', W - M, 12, { align: 'right' });
    doc.setTextColor(255, 255, 255);
    doc.text('ANALYSIS', W - M, 18, { align: 'right' });

    y = 35;

    // ── Section helper ──
    const section = (title, color = [33, 150, 243]) => {
      rect(M, y, W - 2 * M, 7, [20, 32, 52]);
      doc.setTextColor(...color);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text(title.toUpperCase(), M + 3, y + 5);
      y += 10;
      doc.setTextColor(30, 40, 55);
    };

    // ── Row helper ──
    const row = (label, value, unit = '', even = false) => {
      if (even) rect(M, y - 1, W - 2 * M, 7, [240, 244, 250]);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(60, 80, 100);
      doc.text(label, M + 3, y + 4);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 25, 45);
      doc.text(String(value), W - M - 20, y + 4, { align: 'right' });
      if (unit) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(100, 120, 150);
        doc.text(unit, W - M - 2, y + 4, { align: 'right' });
      }
      y += 7;
    };

    // ── Input Parameters ──
    section('System Input Parameters');
    row('Bus Voltage',       (parseFloat(sel_voltage.value) >= 1000) ? (parseFloat(sel_voltage.value)/1000).toFixed(1) + ' kV' : sel_voltage.value + ' V', '', false);
    row('Frequency',         sel_frequency.value + ' Hz', '', true);
    row('Operating Mode',    sel_mode.options[sel_mode.selectedIndex].text, '', false);
    lh(0.3);

    section('Transformer Parameters');
    row('Rating',            inp_trRating.value + ' kVA', '', false);
    row('Impedance (Uk%)',   inp_trImpedance.value + ' %', '', true);
    row('Source Fault Level', parseFloat(inp_srcFaultLvl.value) > 0 ? inp_srcFaultLvl.value + ' MVA' : 'Infinite Bus', '', false);
    lh(0.3);

    section('Generator Parameters', chk_genEnable.checked ? [33, 150, 243] : [150, 160, 180]);
    row('Status',   chk_genEnable.checked && sel_mode.value !== 'grid' ? 'ENABLED' : 'DISABLED', '', false);
    row('Rating',   inp_genRating.value + ' kVA', '', true);
    row("X\"d (Subtransient Reactance)", inp_genXd.value + ' pu', '', false);
    lh(0.3);

    section('Motor Contribution', chk_motorEnable.checked ? [33, 150, 243] : [150, 160, 180]);
    row('Status',              chk_motorEnable.checked ? 'ENABLED' : 'DISABLED', '', false);
    row('Total Connected Load', inp_totalLoad.value + ' kW', '', true);
    row('Motor Load',           inp_motorPct.value + ' %', '', false);
    row('Power Factor',         inp_motorPf.value, '', true);
    row('Contribution Factor k', inp_motorK.value, '', false);
    lh(0.3);

    if (chk_cableEnable.checked) {
      section('Cable Impedance');
      row('Cable Length',  inp_cableLen.value + ' m', '', false);
      row('Resistance R',  inp_cableR.value + ' Ω/km', '', true);
      row('Reactance X',   inp_cableX.value + ' Ω/km', '', false);
      lh(0.3);
    }

    // ── Results ──
    // KPI boxes
    const kpiY = y;
    const kpiW = (W - 2 * M - 9) / 4;
    const kpis = [
      { label: 'TOTAL FAULT CURRENT', val: r.Isc_total.toFixed(3), unit: 'kA (rms)', color: [25, 118, 210] },
      { label: 'FAULT LEVEL',         val: r.S_fault_MVA.toFixed(2), unit: 'MVA',     color: [230, 81, 0] },
      { label: 'PEAK CURRENT',         val: r.Ipeak.toFixed(3),    unit: 'kA (peak)', color: [183, 28, 28] },
      { label: 'RATED CURRENT',        val: r.I_rated.toFixed(0),  unit: 'A (FLA)',   color: [27, 94, 32] },
    ];
    kpis.forEach((k, i) => {
      const bx = M + i * (kpiW + 3);
      rect(bx, kpiY, kpiW, 22, k.color);
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(k.val, bx + kpiW / 2, kpiY + 11, { align: 'center' });
      doc.setFontSize(6);
      doc.setFont('helvetica', 'normal');
      doc.text(k.unit, bx + kpiW / 2, kpiY + 16, { align: 'center' });
      doc.setFontSize(5.5);
      const lines = doc.splitTextToSize(k.label, kpiW - 4);
      doc.text(lines, bx + kpiW / 2, kpiY + 20.5, { align: 'center' });
    });
    y = kpiY + 27;

    section('Contribution Breakdown');
    const contribs = [
      ['Transformer Contribution',     r.Isc_tr.toFixed(3),    r.pct_tr.toFixed(1)],
      ['Generator / DG Contribution',  r.Isc_gen.toFixed(3),   r.pct_gen.toFixed(1)],
      ['Motor Back-Feed Contribution',  r.Isc_motor.toFixed(3), r.pct_motor.toFixed(1)],
      ['TOTAL SHORT-CIRCUIT CURRENT',  r.Isc_total.toFixed(3), '100.0'],
    ];
    contribs.forEach(([lbl, val, pct], idx) => {
      const even = idx % 2 === 1;
      if (idx === 3) {
        rect(M, y - 1, W - 2 * M, 8, [13, 22, 38]);
        doc.setTextColor(255, 255, 255);
      } else {
        if (even) rect(M, y - 1, W - 2 * M, 7, [240, 244, 250]);
        doc.setTextColor(30, 40, 60);
      }
      doc.setFont(idx === 3 ? 'helvetica' : 'helvetica', idx === 3 ? 'bold' : 'normal');
      doc.setFontSize(9);
      doc.text(lbl, M + 3, y + 4);
      doc.setFont('helvetica', 'bold');
      doc.text(val + ' kA', W - M - 25, y + 4, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 120, 150);
      doc.text(pct + ' %', W - M - 2, y + 4, { align: 'right' });
      y += idx === 3 ? 9 : 7;
    });
    lh(0.5);

    // ── Footer ──
    const footY = 285;
    line(M, footY, W - M, footY, [50, 80, 120]);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 25, 45);
    doc.text('Prepared by Rintu Midday', M, footY + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(120, 140, 160);
    doc.text('IEC 60909 Fault Level Analysis  ·  For reference use only — verify results with qualified engineer', M, footY + 9);
    doc.text('Page 1 of 1', W - M, footY + 5, { align: 'right' });

    doc.save('Busbar_Fault_Calculation_Report.pdf');
    setStatus('ready', 'PDF report downloaded successfully');

  } catch (err) {
    setStatus('error', 'PDF generation failed: ' + err.message);
    console.error(err);
  }
});

/* ═══════════════════════════════════════════════════════════
   LIVE INPUT FEEDBACK
   ═══════════════════════════════════════════════════════════ */
['trRating', 'trImpedance', 'genRating', 'genXd', 'totalLoad', 'motorPct', 'motorPf'].forEach(id => {
  const el = $(id);
  if (el) {
    el.addEventListener('input', () => {
      const v = validators[id];
      const val = parseFloat(el.value);
      const errEl = $('err-' + id);
      if (!errEl) return;
      if (el.value === '' || isNaN(val)) {
        clearError(errEl, el);
        return;
      }
      if (v && (val < v.min || val > v.max)) {
        showError(errEl, el, v.msg);
      } else {
        clearError(errEl, el);
      }
    });
  }
});

/* ── Enter key triggers calculate ── */
document.querySelectorAll('.field-input').forEach(el => {
  el.addEventListener('keydown', e => { if (e.key === 'Enter') btn_calc.click(); });
});

/* ═══════════════════════════════════════════════════════════
   INIT
   ═══════════════════════════════════════════════════════════ */
initTheme();
updateModeUI();
setStatus('', 'Enter parameters and click Calculate to begin analysis');
