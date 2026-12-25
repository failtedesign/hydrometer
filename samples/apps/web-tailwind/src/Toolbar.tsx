import { cva } from 'class-variance-authority';
import clsx from 'clsx';
import { Button, Card } from '@failte/ds-react';

// Tailwind's classes: each use is counted where it's written, by the value the theme gives it.
const action = cva('rounded-card px-4 py-2', { // expect-style: token radius expect-style: token spacing expect-style: token spacing
  variants: {
    tone: {
      brand: 'bg-primary text-white', // expect-style: token color expect-style: token color
      legacy: 'bg-legacy hover:bg-[#5b2bd7]', // expect-style: hardcoded color nearest=color.brand.primary~7.3 expect-style: hardcoded color nearest=color.brand.primary~0.1
    },
  },
  defaultVariants: { tone: 'brand' },
});

export function Toolbar({ tone, gap, compact }: { tone: 'brand' | 'legacy'; gap: number; compact: boolean }) {
  return (
    <Card title="Toolbar">{/* expect: ds Card props={"title":"Toolbar"} */}
      <div className={clsx('flex text-sm', compact ? 'gap-2' : 'gap-[18px]', `p-${gap}`)}>{/* expect-style: token type expect-style: token spacing expect-style: hardcoded spacing nearest=space.4~2 expect-style: unresolved spacing */}
        <Button variant="primary" className={action({ tone })}>Save</Button>{/* expect: ds Button props={"variant":"primary","className":{"expression":true}} */}
        <span className="text-muted shadow-sm -mt-1 text-[13px] w-full">Draft</span>{/* expect-style: token color expect-style: hardcoded shadow none expect-style: token spacing expect-style: hardcoded type nearest=font.size.sm~-1 */}
      </div>
    </Card>
  );
}
