import type { ReactNode } from 'react';
import { ThemeProvider } from 'styled-components';
import { theme } from './theme';

// The theme styled-components and Emotion styles read as props.theme.
export function Root({ children }: { children: ReactNode }) {
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>; // expect: third-party ThemeProvider package=styled-components
}
