/** @type {import('next').NextConfig} */
const nextConfig = {
  // Origens permitidas em desenvolvimento (túneis Cloudflare para acesso externo)
  allowedDevOrigins: ['*.trycloudflare.com'],

  // Origens permitidas para Server Actions (evita erro CSRF/Origin mismatch em proxy/Nginx)
  experimental: {
    serverActions: {
      allowedOrigins: [
        'bearbotpro.com.br',
        'www.bearbotpro.com.br',
        'localhost:3000',
      ],
    },
  },
  
  webpack: (config, { isServer }) => {
    // Módulos de Node sem equivalente no navegador
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      path: false,
      crypto: false,
    };

    // Configurações específicas para o servidor
    if (isServer) {
      config.externals.push({
        'utf-8-validate': 'commonjs utf-8-validate',
        'bufferutil': 'commonjs bufferutil',
      });
    }

    return config;
  },

  // Headers de segurança
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          // Isolamento entre origens; credentialless permite CDNs externas (rsms.me, etc.) sem exigir CORP header
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
          // Segurança geral
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline' https://rsms.me",
              "img-src 'self' data: blob:",
              "font-src 'self' https://rsms.me",
              // WebSocket Deriv + HMR dev + OAuth
              "connect-src 'self' ws://localhost:* wss://localhost:* wss://ws.derivws.com wss://api.derivws.com wss://*.derivws.com https://api.derivws.com https://*.derivws.com wss://ws.binaryws.com wss://*.binaryws.com https://*.binaryws.com https://*.deriv.com wss://*.deriv.com https://oauth.deriv.com https://auth.deriv.com",
              "frame-src 'none'",
              "object-src 'none'",
              "base-uri 'self'",
            ].join('; '),
          },
        ],
      },
    ];
  },

  // Redirecionar URL sem WWW para com WWW
  async redirects() {
    return [
      {
        source: '/:path*',
        has: [
          {
            type: 'host',
            value: 'bearbotpro.com.br',
          },
        ],
        destination: 'https://www.bearbotpro.com.br/:path*',
        permanent: true,
      },
    ];
  },

  // Desativar warnings de otimização
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production' ? {
      exclude: ['error', 'warn'],
    } : false,
  },
};

export default nextConfig;