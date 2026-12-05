import { sb, run } from './supabase.js';
import { h } from './ui.js';

const COLS = 'id,name,unit_type,parent_unit_id,unit_code,status';
export const TYPES = ['national', 'county', 'constituency', 'ward', 'branch'];
export const typeLabel = (t) => ({ national: 'National', county: 'County', constituency: 'Constituency', ward: 'Ward', branch: 'Branch' }[t] || t);
export const childType = (t) => TYPES[TYPES.indexOf(t) + 1] || null;

const cache = new Map();
export const clearUnitCache = () => cache.clear();

export async function loadChildren(parentId, { activeOnly = true } = {}) {
  const key = parentId + (activeOnly ? ':a' : ':all');
  if (cache.has(key)) return cache.get(key);
  let q = sb.from('organizational_units').select(COLS).eq('parent_unit_id', parentId).order('name').limit(1000);
  if (activeOnly) q = q.eq('status', 'active');
  const { data } = await run(q);
  cache.set(key, data);
  return data;
}

export async function getUnit(id) {
  const { data } = await run(sb.from('organizational_units').select(COLS).eq('id', id).maybeSingle());
  return data;
}

export async function getNational() {
  const { data } = await run(sb.from('organizational_units').select(COLS).eq('unit_type', 'national').maybeSingle());
  return data;
}

/** [national, county, ..., unit] for a unit id. */
export async function unitChain(id) {
  const chain = []; let cur = id; let guard = 0;
  while (cur && guard++ < 6) {
    const u = await getUnit(cur);
    if (!u) break;
    chain.unshift(u); cur = u.parent_unit_id;
  }
  return chain;
}

export const unitPathLabel = (chain) => chain.filter((u) => u.unit_type !== 'national').map((u) => u.name).join(' › ') || 'National';

/**
 * Cascading selects that drill down to a unit of `targetType`.
 * options: units for the first select. initialPath: ids per level to preselect.
 * Returns { el, ready, get value() }  (value is the target unit id, or null until fully chosen).
 */
export function unitPicker({ options, targetType, initialPath = [], onChange = () => {} }) {
  const el = h('div', { class: 'unit-picker' });
  const levels = [];
  let value = null;
  const set = (v) => { value = v; onChange(v); };

  async function addLevel(units) {
    const idx = levels.length;
    const type = units[0]?.unit_type || targetType;
    const sel = h('select', { required: true, onchange: () => choose(idx) },
      h('option', { value: '' }, `Select ${typeLabel(type).toLowerCase()}…`),
      units.map((u) => h('option', { value: u.id }, u.name)));
    const wrap = h('label', { class: 'field' }, h('span', { class: 'field-label' }, typeLabel(type)), sel);
    el.append(wrap);
    levels.push({ sel, wrap, units });
    const pre = initialPath[idx] ?? (units.length === 1 ? units[0].id : null);
    if (pre && units.some((u) => u.id === pre)) { sel.value = pre; await choose(idx); }
  }

  async function choose(idx) {
    while (levels.length > idx + 1) levels.pop().wrap.remove();
    const { sel, units } = levels[idx];
    const u = units.find((x) => x.id === sel.value);
    if (!u) { set(null); return; }
    if (u.unit_type === targetType) { set(u.id); return; }
    set(null);
    const kids = await loadChildren(u.id);
    if (!kids.length) {
      levels.push({ sel: null, units: [], wrap: h('p', { class: 'hint warn' }, `No active ${typeLabel(childType(u.unit_type)).toLowerCase()} units under ${u.name} yet.`) });
      el.append(levels[levels.length - 1].wrap);
      return;
    }
    await addLevel(kids);
  }

  const ready = options.length ? addLevel(options) : Promise.resolve();
  if (!options.length) el.append(h('p', { class: 'hint warn' }, 'No units available.'));
  return { el, ready, get value() { return value; } };
}
