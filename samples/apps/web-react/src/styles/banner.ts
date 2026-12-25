// A styled-components template: read as CSS, with each ${...} followed in the code.
import styled from 'styled-components';
import { gutter } from '../theme';

export const Banner = styled.section<{ compact?: boolean; accent?: string }>`
  color: ${({ theme }) => theme.colors.primary};
  background: ${({ theme }) => theme.colors.muted};
  padding: ${gutter}px 24px; /* expect-style: hardcoded spacing exact=space.6 */
  margin: ${(p) => (p.compact ? 4 : 8)}px 0; /* expect-style: hardcoded spacing exact=space.1 expect-style: hardcoded spacing exact=space.2 */
  border: 1px solid ${(p) => p.accent}; /* expect-style: unresolved color */
  border-radius: 8px; /* expect-style: hardcoded radius exact=radius.md */
`;
