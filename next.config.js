/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverComponentsExternalPackages: ['sharp', 'pdf-lib', '@pdf-lib/fontkit'],
    // The signature font is read from disk at runtime (lib/signatureFont.ts);
    // make sure it ships with every server function that can draw it.
    outputFileTracingIncludes: {
      '/api/**/*': ['./assets/fonts/*.ttf'],
      '/verify/**/*': ['./assets/fonts/*.ttf'],
    },
  },
  // Permitir imágenes de dominios externos si se necesitase en el futuro
  images: {
    remotePatterns: [],
  },
};

module.exports = nextConfig;
