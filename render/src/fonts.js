import '@fontsource/mukta/400.css';
import '@fontsource/mukta/600.css';
import '@fontsource/mukta/700.css';
import '@fontsource/mukta/800.css';
import { useEffect, useState } from 'react';
import { continueRender, delayRender } from 'remotion';

// Wait until Mukta (Devanagari + Latin) is loaded before any frame renders,
// so conjuncts like क्ष and त्र never fall back to a system font.
export function useBrandFonts() {
  const [handle] = useState(() => delayRender('Loading Mukta'));
  useEffect(() => {
    Promise.all([
      document.fonts.load("800 100px 'Mukta'", 'क्षत्र Aa'),
      document.fonts.load("700 100px 'Mukta'", 'क्षत्र Aa'),
      document.fonts.load("600 100px 'Mukta'", 'क्षत्र Aa'),
    ])
      .then(() => continueRender(handle))
      .catch(() => continueRender(handle));
  }, [handle]);
}
