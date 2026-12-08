import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { I18nProvider } from './i18n';
import { TvToastProvider } from './components/Common/TvToastContext';
import { StorageService } from './services/StorageService';

const initialSettings = StorageService.getSettings();

createRoot(document.getElementById('root')!).render(
  <I18nProvider initialLocale={initialSettings.activeLanguage}>
    <TvToastProvider>
      <App />
    </TvToastProvider>
  </I18nProvider>,
);
