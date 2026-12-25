import type { ReactNode } from 'react';
import { motion } from 'framer-motion';

// A local component whose root element is a third-party component, so its uses are the team's own,
// built on framer-motion. The motion.div written here is one third-party use too.
export function Reveal({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{/* expect: third-party motion.div parent=motion package=framer-motion */}
      {children}
    </motion.div>
  );
}
