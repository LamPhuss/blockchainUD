/** Labelled input with a hint and an error. Extra props go to the <input>. */
export function Field({ label, hint, error, children, ...input }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children ?? <input className="input" aria-invalid={error ? 'true' : undefined} {...input} />}
      {error ? <small className="err">{error}</small> : hint ? <small>{hint}</small> : null}
    </label>
  );
}

/** "12.5" → true for a positive decimal with at most `decimals` places. */
export const isAmount = (v, { decimals = 18, allowZero = false } = {}) => {
  const s = String(v ?? '').trim();
  if (!new RegExp(`^\\d{1,15}(\\.\\d{1,${decimals}})?$`).test(s)) return false;
  return allowZero || Number(s) > 0;
};
