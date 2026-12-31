import { useState } from 'react';
import { locale, t } from '../lib/i18n';
import { pcSetTrust, type PcStatus } from '../lib/native';
import { PC_TRUST, type PcTrustLevel } from '../lib/pc-control';

/** How often the pet asks (ADR 0032). Rust keeps the level and confirms a looser one natively. */
export function PcTrust({
  level,
  onChange,
}: {
  level: PcStatus['trust'];
  onChange: (level: PcTrustLevel) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);

  const choose = async (wanted: PcTrustLevel) => {
    setAsking(true);
    setFailed(false);
    const result = await pcSetTrust(wanted, locale === 'de');
    setAsking(false);
    onChange(result.level);
    setFailed(!result.ok);
  };

  return (
    <fieldset className="pc-trust" disabled={asking}>
      <legend>{t('desktop.pc.trust.title')}</legend>
      {PC_TRUST.map((option) => (
        <label key={option} className="check">
          <input
            type="radio"
            name="pc-trust"
            checked={level === option}
            onChange={() => void choose(option)}
          />
          {t(`desktop.pc.trust.${option}`)}
        </label>
      ))}
      <p className="muted small">{t(`desktop.pc.trust.hint.${level}`)}</p>
      <div role="status" aria-live="polite">
        {asking && <p className="small">{t('desktop.pc.trust.asking')}</p>}
        {failed && <p className="small">{t('desktop.pc.trust.failed')}</p>}
      </div>
    </fieldset>
  );
}
