// Kassenbildschirm: Artikel wählen, Bon zusammenstellen, abschließen.

import { html, useEffect, useMemo, useRef, useState, Icon, Modal, MoneyInput, Segmented, Stepper, useAppState } from '../lib/ui.js';
import * as store from '../lib/store.js';
import { compareNr, eur, fold, uid } from '../lib/util.js';
import { ORDER_TYPES, HALF_PRICE_MODES, checkoutProblems, editorOpts, halfExtraEntry, halfTag, canHalve, halfPrice, priceForSize, timeToday, entriesToSelection, extraLabel, extraPrice, lineTotal, missingSelection, selectionEntries } from '../lib/order.js';
import { customerReceipt, halfLines, kitchenTickets } from '../print/receipt.js';
import { printReceipts } from '../print/index.js';
import { CustomerPicker } from './customers.js';

const TYPE_OPTIONS = [
  { value: 'delivery', label: ORDER_TYPES.delivery, icon: 'truck' },
  { value: 'pickup', label: ORDER_TYPES.pickup, icon: 'bag' },
];

const hue = (i) => (i * 47 + 8) % 360;
const EXTRAS_TAB = 'extras';

/** Hinweis, woher die Lieferkosten stammen. */
function feeHint(cart) {
  const info = cart.feeInfo;
  if (!cart.customer || !info) return '';
  if (info.source === 'zone') return html`<span class="fee-hint ok">· automatisch (${info.place})</span>`;
  if (info.source === 'customer') return html`<span class="fee-hint ok">· wie bei der letzten Lieferung</span>`;
  if (info.source === 'none') return html`<span class="fee-hint bad">· Ort nicht in den Liefergebieten – bitte wählen</span>`;
  return '';
}

function priceLabel(p) {
  const prices = p.v.map((v) => v[1]);
  const min = Math.min(...prices);
  if (prices.every((x) => x === 0)) return 'gratis';
  return prices.some((x) => x !== min) ? `ab ${eur(min)}` : eur(min);
}

// --- Artikel-Dialog: Größe, Extras, Notiz ------------------------------------------

function LineEditor({ product, line, onClose }) {
  const { menu } = useAppState();
  const cat = menu.categories.find((c) => c.id === (product?.cat ?? line?.catId));
  const extrasList = useMemo(
    () => (cat?.extras != null ? menu.products.filter((p) => p.cat === cat.extras && p.active !== false) : []),
    [menu, cat],
  );
  const { settings } = useAppState();
  const [variant, setVariant] = useState(line?.variantIndex ?? 0);
  // Halb/halb: zweite Hälfte aus derselben Kategorie
  const halvable = Boolean(product) && canHalve(cat);
  const [halving, setHalving] = useState(Boolean(line?.halves?.length));
  const [half, setHalf] = useState(() => (line?.halves?.[1] ? menu.products.find((p) => p.id === line.halves[1].productId) ?? null : null));
  const [halfQuery, setHalfQuery] = useState('');
  // Auswahlgruppen: bei halb/halb je Hälfte eine eigene "Ohne"-Gruppe
  const opts = editorOpts(product, halving ? half : null);
  const sizeLabel = product?.v?.[variant]?.[0] ?? '';
  const halfOptions = useMemo(() => {
    if (!halvable || !halving) return [];
    const q = fold(halfQuery.trim());
    return menu.products
      .filter((p) => p.cat === product.cat && p.id !== product.id && p.active !== false && priceForSize(p, sizeLabel, variant) != null)
      .filter((p) => !q || fold(p.nr).startsWith(q) || fold(p.name).includes(q))
      .sort((a, b) => compareNr(a.nr, b.nr));
  }, [menu, product, halvable, halving, halfQuery, sizeLabel, variant]);
  const [qty, setQty] = useState(line?.qty ?? 1);
  const [note, setNote] = useState(line?.note ?? '');
  // Auswahl je Gruppe (Pommes, Ohne, Sauce …)
  const [sel, setSel] = useState(() => entriesToSelection(opts, line?.extras ?? []));
  // Gewählte Extras als Namen – der Preis richtet sich nach der aktuellen Größe.
  const [chosen, setChosen] = useState(() => new Set((line?.extras ?? []).filter((e) => !e.group).map((e) => e.name)));
  // Halb/halb: Extras je Hälfte, und für welchen Teil gerade gewählt wird ('whole' | 0 | 1)
  const [chosenHalf, setChosenHalf] = useState(() =>
    [0, 1].map((k) => {
      const h = line?.halves?.[k];
      return new Set(h ? (line.extras ?? []).filter((e) => e.group === `Extras ${halfTag(h)}`).map((e) => e.name) : []);
    }),
  );
  const [extraTarget, setExtraTarget] = useState('whole');

  const priceOf = (extra) => (product ? extraPrice(extra, product, variant) : extra.v[0][1]);
  // Extras, die es in der gewählten Größe gibt (Käserand z. B. nicht bei 40x60)
  const availableExtras = extrasList.filter((e) => priceOf(e) != null);
  const pieces = halving && half ? [product, half] : [];
  const target = pieces.length ? extraTarget : 'whole';
  const halfMode = settings.order.halfExtraPrice ?? 'full';
  const extras = [
    ...selectionEntries(opts, sel),
    ...availableExtras.filter((e) => chosen.has(e.name)).map((e) => ({ id: e.id, name: e.name, price: priceOf(e) })),
    ...pieces.flatMap((p, k) => availableExtras.filter((e) => chosenHalf[k].has(e.name)).map((e) => halfExtraEntry(e, priceOf(e), p, halfMode))),
    // Angaben, die es in der Speisekarte nicht mehr gibt, bleiben an der Position erhalten
    // (nicht aber "Ohne" einer Hälfte, wenn nicht mehr halbiert wird).
    ...(line?.extras ?? []).filter((e) =>
      e.group ? !opts.some((g) => g.name === e.group) && !e.group.includes('½') && !(product?.opts ?? []).some((g) => g.name === e.group) : chosen.has(e.name) && !extrasList.some((x) => x.name === e.name),
    ),
  ];
  const ownPrice = product ? (product.v[variant] ?? product.v[0])[1] : line.unitPrice;
  const halfOther = halving && half ? priceForSize(half, sizeLabel, variant) : null;
  const base = halfOther != null ? halfPrice(ownPrice, halfOther, settings.order.halfPrice) : ownPrice;
  const total = (base + extras.reduce((s, e) => s + e.price, 0)) * qty;
  const missing = [...missingSelection(opts, sel), ...(halving && !half ? ['zweite Hälfte'] : [])];

  // Beim Halbieren gilt ein schon gewähltes "Ohne" für die erste Hälfte – und umgekehrt.
  const toggleHalving = () => {
    const next = { ...sel };
    for (const g of (product?.opts ?? []).filter((g) => g.type === 'many')) {
      const halfName = `${g.name} ½ ${product.nr || product.name}`;
      if (halving) next[g.name] = new Set(sel[halfName] ?? []);
      else next[halfName] = new Set(sel[g.name] ?? []);
    }
    setSel(next);
    setHalving(!halving);
    setExtraTarget('whole');
  };

  const toggle = (name) => {
    if (target === 'whole') {
      const next = new Set(chosen);
      next.has(name) ? next.delete(name) : next.add(name);
      return setChosen(next);
    }
    const sets = chosenHalf.map((x) => new Set(x));
    sets[target].has(name) ? sets[target].delete(name) : sets[target].add(name);
    setChosenHalf(sets);
  };
  const isChosen = (name) => (target === 'whole' ? chosen : chosenHalf[target]).has(name);
  const shownPrice = (e) => (target === 'whole' || halfMode !== 'half' ? priceOf(e) : Math.round(priceOf(e) / 2));
  const pieceLabel = (p) => `½ ${[p.nr, p.name].filter(Boolean).join(' ')}`;
  const choose = (g, i, name) => {
    if (g.type !== 'many') return setSel({ ...sel, [g.name]: i });
    const next = new Set(sel[g.name]);
    next.has(name) ? next.delete(name) : next.add(name);
    setSel({ ...sel, [g.name]: next });
  };

  const save = () => {
    if (missing.length) return;
    const halfProduct = halving ? half : null;
    if (line) {
      const patch = product ? store.makeLine(product, variant, { qty, extras, note, half: halfProduct }) : { qty, extras, note: note.trim() };
      // Ohne Halbieren: Felder der halb/halb-Position zurücksetzen
      store.updateLine(line.key, { halves: undefined, ...patch, key: line.key });
    } else {
      store.addLine(store.makeLine(product, variant, { qty, extras, note, half: halfProduct }));
    }
    onClose();
  };

  const title = [product?.nr ?? line?.nr, product?.name ?? line?.name].filter(Boolean).join(' · ');
  return html`<${Modal}
    title=${title}
    onClose=${onClose}
    size=${extrasList.length > 8 || halving ? 'lg' : 'md'}
    footer=${html`
      ${line &&
      html`<button
        class="btn danger ghost"
        onClick=${() => {
          store.removeLine(line.key);
          onClose();
        }}
      >
        <${Icon} name="trash" /> Entfernen
      </button>`}
      <span class="spacer"></span>
      <${Stepper} value=${qty} onChange=${setQty} />
      <button class="btn primary big" disabled=${missing.length > 0} onClick=${save}>
        ${missing.length ? `Bitte ${missing.join(' und ')} wählen` : `${line ? 'Übernehmen' : 'Hinzufügen'} · ${eur(total)}`}
      </button>
    `}
  >
    ${product?.desc && html`<p class="muted editor-desc">${product.desc}</p>`}
    ${product &&
    product.v.length > 1 &&
    html`<div class="variants">
      ${product.v.map(
        ([label, price], i) =>
          html`<button class="variant ${i === variant ? 'on' : ''}" onClick=${() => setVariant(i)}>
            <strong>${label || 'Standard'}</strong><span>${eur(price)}</span>
          </button>`,
      )}
    </div>`}
    ${halvable &&
    html`<div class="half-box ${halving ? 'on' : ''}">
      <button class="btn ${halving ? 'on' : ''}" aria-pressed=${halving} onClick=${toggleHalving}>½ Pizza halbieren</button>
      ${halving &&
      html`<div class="half-summary">
        <span>½ ${product.nr} ${product.name} <span class="muted">${eur(ownPrice)}</span></span>
        <span>+ ${half ? html`½ ${half.nr} ${half.name} <span class="muted">${eur(halfOther)}</span>` : html`<em>zweite Hälfte wählen</em>`}</span>
        ${half && html`<strong>= ${eur(base)} <span class="muted small">(${HALF_PRICE_MODES[settings.order.halfPrice] ?? HALF_PRICE_MODES.max})</span></strong>`}
      </div>`}
    </div>`}
    ${halving &&
    html`<h3 class="section-title">Zweite Hälfte (${sizeLabel})</h3>
      <div class="search half-search">
        <${Icon} name="search" />
        <input type="search" autocomplete="off" autocorrect="off" spellcheck=${false} placeholder="Nr. oder Name der zweiten Hälfte" value=${halfQuery} onInput=${(e) => setHalfQuery(e.target.value)} />
      </div>
      <div class="half-grid">
        ${halfOptions.map(
          (p) =>
            html`<button class="half-opt ${half?.id === p.id ? 'on' : ''}" aria-pressed=${half?.id === p.id} onClick=${() => setHalf(p)}>
              <span class="nr">${p.nr}</span><span class="half-name">${p.name}</span><span class="extra-price">${eur(priceForSize(p, sizeLabel, variant), { symbol: false })}</span>
            </button>`,
        )}
        ${halfOptions.length === 0 && html`<p class="muted">Keine passende Pizza gefunden.</p>`}
      </div>`}
    ${opts.map(
      (g) =>
        html`<h3 class="section-title">${g.type === 'many' ? `${g.label ?? g.name} – Zutaten weglassen` : g.name}${g.required ? html` <span class="req">Pflicht</span>` : ''}</h3>
          <div class="extras ${g.type === 'many' ? 'without' : 'choice'}">
            ${g.choices.map(([name, price], i) => {
              const on = g.type === 'many' ? sel[g.name]?.has(name) : sel[g.name] === i;
              return html`<button class="extra ${on ? 'on' : ''}" aria-pressed=${on} onClick=${() => choose(g, i, name)}>
                <span>${g.type === 'many' ? `ohne ${name}` : name}</span>
                ${price > 0 && html`<span class="extra-price">+${eur(price, { symbol: false })}</span>`}
              </button>`;
            })}
          </div>`,
    )}
    ${availableExtras.length > 0 &&
    html`<h3 class="section-title">Extras</h3>
      ${pieces.length > 0 &&
      html`<div class="extra-target">
        <span class="field-label">Für</span>
        <${Segmented}
          options=${[{ value: 'whole', label: 'Ganze Pizza' }, ...pieces.map((p, k) => ({ value: k, label: pieceLabel(p) }))]}
          value=${target}
          onChange=${setExtraTarget}
        />
        <div class="extra-summary muted small">
          ${[['Ganze Pizza', chosen], ...pieces.map((p, k) => [halfTag(p), chosenHalf[k]])].map(
            ([label, set]) =>
              html`<span><strong>${label}:</strong> ${availableExtras.filter((e) => set.has(e.name)).map((e) => e.name).join(', ') || '–'}</span>`,
          )}
        </div>
      </div>`}
      <div class="extras">
        ${availableExtras.map(
          (e) =>
            html`<button class="extra ${isChosen(e.name) ? 'on' : ''}" onClick=${() => toggle(e.name)}>
              <span>${e.name}</span><span class="extra-price">${shownPrice(e) ? `+${eur(shownPrice(e), { symbol: false })}` : 'gratis'}</span>
            </button>`,
        )}
      </div>`}
    <h3 class="section-title">Notiz für die Küche</h3>
    <input type="text" class="input" placeholder="z. B. gut durch, Sauce extra …" value=${note} onInput=${(e) => setNote(e.target.value)} />
  <//>`;
}

// --- Freier Artikel -------------------------------------------------------------------

function CustomItem({ onClose }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState(null);
  const [tax, setTax] = useState(7);
  const ok = name.trim() && price != null && price >= 0;
  const add = () => {
    store.addLine({ key: uid(), productId: null, catId: null, nr: '', name: name.trim(), variant: '', variantIndex: 0, unitPrice: price, qty: 1, tax, extras: [], note: '' });
    onClose();
  };
  return html`<${Modal}
    title="Freier Artikel"
    onClose=${onClose}
    size="sm"
    footer=${html`<span class="spacer"></span><button class="btn primary big" disabled=${!ok} onClick=${add}>Hinzufügen</button>`}
  >
    <div class="form">
      <label class="field wide"><span class="field-label">Bezeichnung</span>
        <input type="text" class="input" value=${name} onInput=${(e) => setName(e.target.value)} />
      </label>
      <label class="field"><span class="field-label">Preis (€)</span>
        <${MoneyInput} value=${price} onCommit=${setPrice} onLive=${setPrice} />
      </label>
      <div class="field"><span class="field-label">MwSt.</span>
        <${Segmented} options=${[{ value: 7, label: '7 %' }, { value: 19, label: '19 %' }]} value=${tax} onChange=${setTax} />
      </div>
    </div>
  <//>`;
}

// --- Abschluss ------------------------------------------------------------------------

/**
 * Bestellung direkt abschließen: Zahlung bar, Bons nach den Druckereinstellungen.
 * Nur wenn etwas fehlt, kommt eine Rückfrage. Gibt false zurück, wenn nicht abgeschlossen wurde.
 */
async function checkout(settings, menu) {
  const problems = checkoutProblems(store.state.cart, store.cartTotals());
  if (problems.length && !confirm(`${problems.join('\n')}\n\nTrotzdem abschließen?`)) return false;
  let order;
  try {
    order = await store.completeOrder({ payment: 'cash' });
  } catch (e) {
    console.error(e);
    store.toast(`Bestellung konnte nicht gespeichert werden: ${e.message}`, 'error');
    return false;
  }
  const p = settings.printer;
  const jobs = [];
  if (p.printKitchen) jobs.push(...kitchenTickets(order, menu.categories, { size: p.kitchenSize }));
  if (p.printCustomer) for (let i = 0; i < Math.max(1, p.customerCopies ?? 1); i++) jobs.push(customerReceipt(order, settings));
  try {
    const res = await printReceipts(jobs, settings, { drawer: true });
    store.toast(`Bestellung #${order.dayNr} gespeichert${res.printed ? ' und gedruckt' : p.driver === 'none' ? ' (kein Drucker eingerichtet)' : ''}.`, 'ok');
    if (res.paperNearEnd) store.toast('Hinweis: Die Papierrolle ist fast leer.', 'info', 7000);
  } catch (e) {
    console.error(e);
    store.toast(`Bestellung #${order.dayNr} ist gespeichert, aber: ${e.message} Unter „Bestellungen“ kann der Bon erneut gedruckt werden.`, 'error', 12000);
  }
  return true;
}

// --- Bon (rechte Spalte) ----------------------------------------------------------------

function Ticket({ onEdit, onCustomer }) {
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    if (busy) return; // Doppeltipp: nicht zweimal abschließen
    setBusy(true);
    try {
      await checkout(store.state.settings, store.state.menu);
    } finally {
      setBusy(false);
    }
  };
  const { cart, settings } = useAppState();
  const totals = store.cartTotals();
  const listRef = useRef();
  const count = cart.lines.length;
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [count]);
  const c = cart.customer;

  return html`<aside class="ticket">
    <div class="ticket-head">
      <${Segmented} options=${TYPE_OPTIONS} value=${cart.type} onChange=${store.setOrderType} />
      <button class="customer-btn ${c ? 'has' : ''}" onClick=${onCustomer}>
        <${Icon} name=${c ? 'user' : 'phone'} />
        ${c
          ? html`<span class="customer-info">
              <strong>${c.name || c.phone || 'Kunde'}</strong>
              <span>${[c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || c.phone}</span>
              ${c.note && html`<em>${c.note}</em>`}
            </span>`
          : html`<span class="customer-info"><strong>Kunde wählen</strong><span>Telefonnummer oder Name suchen</span></span>`}
        ${c &&
        html`<span
          class="customer-clear"
          role="button"
          aria-label="Kunde entfernen"
          onClick=${(e) => {
            e.stopPropagation();
            store.pickCustomer(null);
          }}
          ><${Icon} name="x" size=${18}
        /></span>`}
      </button>
    </div>

    <div class="ticket-lines" ref=${listRef}>
      ${count === 0 && html`<div class="empty"><${Icon} name="receipt" size=${40} /><p>Noch keine Artikel.<br />Artikel antippen oder Nummer eingeben.</p></div>`}
      ${cart.lines.map(
        (l) =>
          html`<div class="line" key=${l.key}>
            <div class="line-qty">
              <button class="qty-btn" onClick=${() => store.changeQty(l.key, -1)} aria-label="Weniger"><${Icon} name=${l.qty === 1 ? 'trash' : 'minus'} size=${16} /></button>
              <span>${l.qty}</span>
              <button class="qty-btn" onClick=${() => store.changeQty(l.key, 1)} aria-label="Mehr"><${Icon} name="plus" size=${16} /></button>
            </div>
            <button class="line-main" onClick=${() => onEdit(l)}>
              <span class="line-title">${l.nr && html`<span class="nr">${l.nr}</span>`} ${l.name} ${l.variant && html`<span class="line-variant">${l.variant}</span>`}</span>
              ${l.halves?.length > 0 && html`<span class="line-halves">${halfLines(l).join(' + ')}</span>`}
              ${l.extras.length > 0 && html`<span class="line-extras">${l.extras.map(extraLabel).join(', ')}</span>`}
              ${l.note && html`<span class="line-note">» ${l.note}</span>`}
            </button>
            <div class="line-price">${eur(lineTotal(l), { symbol: false })}</div>
          </div>`,
      )}
    </div>

    <div class="ticket-foot">
      <div class="due-row">
        <span class="due-label">Zeit</span>
        <button class="chip ${cart.dueTime ? '' : 'on'}" onClick=${() => store.setCart({ dueTime: '' })}>Sofort</button>
        <label class="chip time-chip ${cart.dueTime ? 'on' : ''}">
          <${Icon} name="clock" size=${16} />
          <input type="time" step="300" value=${cart.dueTime} aria-label="Vorbestellung: Uhrzeit" onChange=${(e) => store.setCart({ dueTime: e.target.value })} />
          ${!cart.dueTime && html`<span>Uhrzeit</span>`}
        </label>
      </div>
      <input
        type="text"
        class="input note-input"
        placeholder="Notiz zur Bestellung (z. B. klingeln bei …)"
        value=${cart.note}
        onInput=${(e) => store.setCart({ note: e.target.value })}
      />
      ${cart.type === 'delivery' &&
      html`<div class="fee">
        <span class="fee-label">Lieferkosten ${feeHint(cart)}</span>
        <div class="chips">
          ${settings.order.deliveryFees.map(
            (f) => html`<button class="chip ${cart.deliveryFee === f ? 'on' : ''}" onClick=${() => store.setDeliveryFee(cart.deliveryFee === f ? 0 : f)}>${f === 0 ? 'frei' : eur(f, { symbol: false })}</button>`,
          )}
          <${MoneyInput} value=${cart.deliveryFee === 0 || settings.order.deliveryFees.includes(cart.deliveryFee) ? null : cart.deliveryFee} onCommit=${(v) => store.setDeliveryFee(Math.max(0, v ?? 0))} placeholder="Betrag" aria-label="Lieferkosten frei eingeben" />
        </div>
      </div>`}
      <div class="totals">
        ${totals.deliveryFee > 0 && html`<div class="total-row"><span>Zwischensumme</span><span>${eur(totals.items)}</span></div>
          <div class="total-row"><span>Lieferkosten</span><span>${eur(totals.deliveryFee)}</span></div>`}
        <div class="total-row grand"><span>Summe</span><span>${eur(totals.total)}</span></div>
      </div>
      <div class="ticket-actions">
        <button
          class="btn"
          disabled=${count === 0 && !c && !cart.note && !cart.deliveryFee}
          onClick=${() => (count === 0 || confirm('Aktuelle Bestellung wirklich verwerfen?')) && store.clearCart()}
          aria-label="Bestellung verwerfen"
        >
          <${Icon} name="trash" />
        </button>
        <button class="btn primary big grow" disabled=${count === 0 || busy} onClick=${finish}>
          <${Icon} name="check" /> ${busy ? 'Wird abgeschlossen …' : `Abschließen · ${eur(totals.total)}`}
        </button>
      </div>
    </div>
  </aside>`;
}

// --- Hauptansicht -----------------------------------------------------------------------

// --- Nummernfeld: Artikelnummern ohne iPad-Tastatur eintippen ---------------------------

function Numpad({ value, letters, target, count, onChange, onEnter }) {
  const press = (ch) => {
    document.activeElement?.blur?.(); // eine offene Bildschirmtastatur schließen
    onChange(value + ch);
  };
  const key = (ch) => html`<button class="numkey" onClick=${() => press(ch)}>${ch}</button>`;
  const clear = html`<button class="numkey fn" disabled=${!value} onClick=${() => onChange('')} aria-label="Eingabe löschen">C</button>`;
  return html`<aside class="numpad" aria-label="Nummernfeld">
    <div class="numpad-display ${!value ? 'idle' : !target && !count ? 'none' : ''}">
      <strong>${value || html`<span class="muted">Artikel-Nr.</span>`}</strong>
      <span>${!value ? 'Nummer eintippen' : target ? `${target.name} · ${priceLabel(target)}` : count ? `${count} Artikel passen` : 'Kein Artikel gefunden'}</span>
    </div>
    <div class="numpad-keys">
      ${['7', '8', '9', '4', '5', '6', '1', '2', '3'].map(key)}
      ${letters.length === 1 ? key(letters[0]) : clear} ${key('0')}
      <button class="numkey fn" disabled=${!value} onClick=${() => onChange(value.slice(0, -1))} aria-label="Letztes Zeichen löschen"><${Icon} name="backspace" size=${32} /></button>
      ${letters.length > 1 && letters.map(key)}
    </div>
    <div class="numpad-actions">
      ${letters.length === 1 && clear}
      <button class="btn primary big grow" disabled=${!target} onClick=${onEnter}>Hinzufügen</button>
    </div>
  </aside>`;
}

export function PosView() {
  const { menu, settings, cart } = useAppState();
  const [catId, setCatId] = useState(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null); // { product, line }
  const [dialog, setDialog] = useState(null); // 'customer' | 'custom'
  const searchRef = useRef();
  const productsRef = useRef();

  // Eingabe leeren: nach jedem Artikel, der auf den Bon kommt, und nach jeder Bestellung (Bon wieder leer) –
  // dann auch zurück zur ersten Kategorie und an den Anfang der Liste.
  const itemCount = cart.lines.reduce((n, l) => n + l.qty, 0);
  const prevCount = useRef(itemCount);
  useEffect(() => {
    const before = prevCount.current;
    prevCount.current = itemCount;
    if (itemCount > before) setQuery('');
    else if (itemCount === 0 && before > 0) {
      setQuery('');
      setCatId(null);
      if (productsRef.current) productsRef.current.scrollTop = 0;
    }
  }, [itemCount]);

  const cats = menu.categories;
  // Reine Extras-Kategorien teilen sich einen Reiter – das spart Platz in der Leiste.
  const mainCats = cats.filter((c) => !c.isExtras);
  const extrasIds = new Set(cats.filter((c) => c.isExtras).map((c) => c.id));
  const showExtras = catId === EXTRAS_TAB && extrasIds.size > 0;
  const activeCat = showExtras ? null : (mainCats.find((c) => c.id === catId) ?? mainCats[0] ?? cats[0]);
  const q = fold(query.trim());

  const products = useMemo(() => {
    const active = menu.products.filter((p) => p.active !== false);
    if (!q) return active.filter((p) => (showExtras ? extrasIds.has(p.cat) : p.cat === activeCat?.id));
    const hits = active.filter((p) => fold(p.nr).startsWith(q) || fold(p.name).includes(q));
    // Exakte Artikelnummer zuerst, dann nach Nummer sortiert.
    return hits.sort((a, b) => (fold(b.nr) === q) - (fold(a.nr) === q) || compareNr(a.nr, b.nr));
  }, [menu, activeCat, showExtras, q]);

  const pick = (product) => {
    // Mehrere Größen, Auswahlmöglichkeiten (Pommes, Zutaten, Sauce) oder Extras: erst den Dialog zeigen.
    const hasExtras = menu.categories.find((c) => c.id === product.cat)?.extras != null;
    if (product.v.length > 1 || product.opts?.length || hasExtras) setEditing({ product });
    else store.addLine(store.makeLine(product));
  };

  // Was "Enter" bzw. "Hinzufügen" auswählt: die exakte Artikelnummer, sonst den einzigen Treffer.
  const exact = q ? products.filter((p) => fold(p.nr) === q) : [];
  const target = !q ? null : exact.length === 1 ? exact[0] : products.length === 1 ? products[0] : null;
  const submit = () => {
    if (!target) return;
    pick(target);
    setQuery('');
  };
  const onSearchKey = (e) => e.key === 'Enter' && submit();

  const numpad = settings.ui.numpad;
  // Buchstaben, die in Artikelnummern vorkommen (z. B. "a" in 221a), bekommen eine eigene Taste.
  const letters = useMemo(() => [...new Set(menu.products.flatMap((p) => [...fold(p.nr).replace(/[^a-z]/g, '')]))].sort(), [menu]);

  const editLine = (line) => setEditing({ line, product: menu.products.find((p) => p.id === line.productId) });
  const catIndex = (id) => cats.findIndex((c) => c.id === id);

  return html`<div class="pos">
    <section class="pos-main">
      <div class="pos-top">
        <div class="search">
          <${Icon} name="search" />
          <input
            ref=${searchRef}
            type="search"
            enterkeyhint="done"
            autocomplete="off"
            autocorrect="off"
            spellcheck=${false}
            placeholder="Artikel-Nr. oder Name – Enter fügt hinzu"
            value=${query}
            onInput=${(e) => setQuery(e.target.value)}
            onKeyDown=${onSearchKey}
          />
          ${query && html`<button class="btn icon-btn ghost" onClick=${() => (setQuery(''), searchRef.current?.focus())} aria-label="Suche leeren"><${Icon} name="x" /></button>`}
        </div>
        <button
          class="btn icon-btn ${numpad ? 'on' : ''}"
          aria-pressed=${numpad}
          aria-label=${numpad ? 'Nummernfeld ausblenden' : 'Nummernfeld einblenden'}
          onClick=${() => store.saveSettings('ui', { numpad: !numpad })}
        >
          <${Icon} name="keypad" />
        </button>
        <button class="btn" onClick=${() => setDialog('custom')}><${Icon} name="plus" /> Freier Artikel</button>
      </div>
      <nav class="cats">
        ${mainCats.map(
          (c) =>
            html`<button class="cat ${!q && c.id === activeCat?.id ? 'on' : ''}" style=${`--hue:${hue(catIndex(c.id))}`} onClick=${() => (setCatId(c.id), setQuery(''))}>
              ${c.name}
            </button>`,
        )}
        ${extrasIds.size > 0 &&
        html`<button class="cat plain extras-cat ${!q && showExtras ? 'on' : ''}" onClick=${() => (setCatId(EXTRAS_TAB), setQuery(''))}>Extras</button>`}
      </nav>
      <div class="pos-body">
      <div class="products" ref=${productsRef}>
        ${products.length === 0 && html`<div class="empty"><p>${q ? `Kein Artikel für „${query}“ gefunden.` : 'In dieser Kategorie gibt es keine Artikel.'}</p></div>`}
        ${products.map(
          (p) =>
            html`<button class="product" key=${p.id} style=${`--hue:${hue(catIndex(p.cat))}`} onClick=${() => pick(p)}>
              <span class="product-top">${p.nr ? html`<span class="nr">${p.nr}</span>` : html`<span></span>`}<span class="product-price">${priceLabel(p)}</span></span>
              <span class="product-name">${p.name}</span>
              ${(p.desc || extrasIds.has(p.cat)) && html`<span class="product-desc">${p.desc || cats[catIndex(p.cat)]?.name}</span>`}
            </button>`,
        )}
      </div>
      ${numpad && html`<${Numpad} value=${query} letters=${letters} target=${target} count=${q ? products.length : 0} onChange=${setQuery} onEnter=${submit} />`}
      </div>
    </section>

    <${Ticket} onEdit=${editLine} onCustomer=${() => setDialog('customer')} />

    ${editing && html`<${LineEditor} product=${editing.product} line=${editing.line} onClose=${() => setEditing(null)} />`}
    ${dialog === 'custom' && html`<${CustomItem} onClose=${() => setDialog(null)} />`}
    ${dialog === 'customer' &&
    html`<${CustomerPicker}
      onClose=${() => setDialog(null)}
      onPick=${(customer) => {
        store.pickCustomer(customer);
        setDialog(null);
      }}
    />`}
  </div>`;
}
