// banks.js — which BANK a personal bill is debited from (v29). Pure, no DOM.
//   settings.banks = { giorgi: [{ id, name }], nino: [...] } — the first one is the main bank
//   template.bank / transaction.bank = id (missing or unknown = the main bank)
// The shared account stays one account. Without banks everything works as before.

export const BANK_HINTS = ['Sparkasse', 'N26', 'ING', 'DKB', 'Commerzbank', 'Deutsche Bank', 'Postbank', 'Volksbank', 'Revolut'];

export const banksOf = (settings, person) => {
  const list = settings && settings.banks && settings.banks[person];
  return Array.isArray(list) ? list.filter(b => b && b.id && b.name) : [];
};

/** The bank an entry (or template) is debited from; null = shared account or no banks set up. */
export function bankOf(rec, settings) {
  const list = banksOf(settings, rec && rec.account);
  return list.find(b => b.id === rec.bank) || list[0] || null;
}

/** Its name for lists — only when the person has more than one bank. */
export const bankLabel = (rec, settings) => (banksOf(settings, rec && rec.account).length > 1 ? bankOf(rec, settings).name : '');

/** A first guess for the setup screen: a bill named after a bank ("N26 …") belongs to it. */
export function guessBank(rec, list) {
  const n = String(rec.name || '').toLowerCase();
  return list.find(b => b.id === rec.bank) || list.find(b => b.name && n.includes(b.name.toLowerCase())) || list[0];
}
