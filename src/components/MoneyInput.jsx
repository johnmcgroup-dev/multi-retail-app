import { useEffect, useRef, useState } from 'react';
import { getCompanySettings } from '../db/companySettings';
import { interpretMoneyText, toPlain } from '../db/money';

const show = (value, code) => (value === null || value === undefined || value === '' || Number.isNaN(value) ? '' : toPlain(value, code));

// A box for typing an amount of money. It is the ONLY way a screen reads money from a person.
//  - `value` and what `onChange` receives are WHOLE MINOR UNITS (kobo, cents), or null when the box is empty.
//  - What is typed is read exactly: no decimal arithmetic, and more decimal places than the currency has is
//    refused (with a message) instead of rounded. An unreadable amount gives NaN and blocks the form from being
//    sent, so a typing mistake can never quietly become zero.
export default function MoneyInput({ value, onChange, currency, placeholder, required, disabled, className, title, id }) {
  const code = currency || getCompanySettings().currency_code;
  const [text, setText] = useState(() => show(value, code));
  const [problem, setProblem] = useState('');
  const emitted = useRef(value);
  const box = useRef(null);

  // Something other than typing changed the value (the form was cleared, another record opened): show it.
  useEffect(() => {
    if (!Object.is(value, emitted.current)) {
      emitted.current = value;
      setText(show(value, code));
      setProblem('');
    }
  }, [value, code]);
  // The currency changed: the same whole number is shown with that currency's decimal places.
  useEffect(() => { setText(show(emitted.current, code)); }, [code]);
  useEffect(() => { box.current?.setCustomValidity(problem); }, [problem]);

  function handleChange(e) {
    const typed = e.target.value;
    const read = interpretMoneyText(typed, code);
    setText(typed);
    setProblem(read.problem);
    emitted.current = read.value;
    onChange(read.value);
  }

  return (
    <>
      <input
        ref={box} type="text" inputMode="decimal" autoComplete="off" id={id} title={title} className={className}
        placeholder={placeholder} value={text} onChange={handleChange} required={required} disabled={disabled}
        aria-invalid={!!problem}
      />
      {problem && <span className="modal-error money-problem">{problem}</span>}
    </>
  );
}
