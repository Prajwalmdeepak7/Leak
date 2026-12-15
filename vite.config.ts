import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      {
        name: 'copy-static-leak-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          if (!fs.existsSync(distDir)) return;

          const staticFiles = ['styles.css', 'app.js', 'engine.js', 'papaparse.min.js'];
          for (const file of staticFiles) {
            const src = path.resolve(__dirname, file);
            if (fs.existsSync(src)) {
              fs.copyFileSync(src, path.resolve(distDir, file));
            }
          }

          const samplesSrc = path.resolve(__dirname, 'samples');
          const samplesDist = path.resolve(distDir, 'samples');
          if (fs.existsSync(samplesSrc)) {
            fs.cpSync(samplesSrc, samplesDist, { recursive: true, force: true });
          }
        },
      },
    ],
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
