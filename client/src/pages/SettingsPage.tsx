import { useState } from 'react';
import { useSession } from '../lib/auth.tsx';
import { t } from '../lib/i18n.tsx';
import { MakerSettingsForm } from '../components/MakerSettingsForm.tsx';
import { SiteSettings } from '../components/SiteSettings.tsx';

/** A Maker's own settings, and for the site owner the site's as well. */
export function SettingsPage() {
  const { isMaker, isSiteOwner } = useSession();
  const [tab, setTab] = useState<'maker' | 'site'>(isMaker ? 'maker' : 'site');
  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Settings')}</h1>
          <p>{tab === 'maker' ? t('Your prices, your timing and what others see of you.') : t('The site itself, and who has an account. Other Makers can’t see this.')}</p>
        </div>
      </div>
      {isMaker && isSiteOwner && (
        <div className="tabs" role="tablist">
          <button className={tab === 'maker' ? 'on' : ''} onClick={() => setTab('maker')} role="tab" aria-selected={tab === 'maker'}>
            {t('Your printing')}
          </button>
          <button className={tab === 'site' ? 'on' : ''} onClick={() => setTab('site')} role="tab" aria-selected={tab === 'site'}>
            {t('The site')}
          </button>
        </div>
      )}
      {tab === 'maker' ? <MakerSettingsForm /> : <SiteSettings />}
    </>
  );
}
