import React, { useMemo, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from '@dr.pogodin/react-helmet';
import { useHelmetJsonLd } from '../hooks/useHelmet';
import { BUSINESS_INFO } from '../data/seo';
import { generateBusinessLocationSchemas } from '../utils/localBusinessSchema';
import { useRandomProductImage } from '../hooks/useRandomProductImage';
import SolutionsOverview from './SolutionsOverview';
import ParallaxBanner from './ParallaxBanner';
import { CATALOG_PATH, categoryPath } from '../utils/routes';

/**
 * About Component - Ejemplo de página de inicio con Helmet
 * 
 * Mejoras:
 * - Reemplazo de useMetaTags/useJsonLd con Helmet
 * - useMemo para esquemas JSON-LD
 * - React.memo en exportación
 * - Meta tags dinámicos
 * - Sección de especialidades con navegación a categorías
 * - Efectos de scroll usando Intersection Observer (eficiente)
 */
const AboutComponent: React.FC = () => {
  const sectionsRef = useRef<HTMLDivElement>(null);

  const regions = [
    "Oaxaca", "Puebla", "Veracruz", "Chiapas", "Guerrero"
  ];

  // Especialidades mapeadas a categorías reales
  const expertises = [
    { title: "Arquitectónica y Decorativo", desc: "Soluciones residenciales y decorativas de alta durabilidad.", categoryId: "decorativo", icon: "🏠" },
    { title: "Automotriz", desc: "Sistemas de repintado profesional y alta gama.", categoryId: "automotriz", icon: "🚗" },
    { title: "Maderas", desc: "Barnices y tintas que realzan la belleza natural.", categoryId: "maderas", icon: "🪵" },
    { title: "Industrial", desc: "Recubrimientos de alto desempeño para máxima protección.", categoryId: "decorativo", icon: "⚙️" }
  ];

  // Keywords optimizados (máximo 5)
  const keywords = useMemo(() =>
    "pinturas, diamante, oaxaca, 30 años, premium",
    []
  );

  // Imagen aleatoria de /img/product para og:image
  const ogImage = useRandomProductImage();

  // Schema LocalBusiness memoizado
  const localBusinessSchema = useMemo(() => ({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${BUSINESS_INFO.url}/#organization`,
    'name': BUSINESS_INFO.name,
    'description': BUSINESS_INFO.description,
    'url': BUSINESS_INFO.url,
    'logo': BUSINESS_INFO.logo,
    'brand': {
      '@type': 'Brand',
      '@id': `${BUSINESS_INFO.brandUrl}/#brand`,
      'name': BUSINESS_INFO.brandName,
      'url': BUSINESS_INFO.brandUrl
    },
    'foundingDate': '1996',
    'areaServed': regions,
    'sameAs': BUSINESS_INFO.sameAs,
    'location': generateBusinessLocationSchemas().map(({ '@id': id }) => ({ '@id': id }))
  }), []);

  // Schema BreadcrumbList
  const breadcrumbSchema = useMemo(() => ({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': [
      {
        '@type': 'ListItem',
        'position': 1,
        'name': 'Inicio',
        'item': `${BUSINESS_INFO.url}/`
      }
    ]
  }), []);

  // Inyectar JSON-LD
  useHelmetJsonLd(localBusinessSchema);
  useHelmetJsonLd(breadcrumbSchema);

  // ✅ Efecto de scroll eficiente con Intersection Observer
  useEffect(() => {
    const elements = document.querySelectorAll('[data-scroll-animate]');
    
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('scroll-in');
          observer.unobserve(entry.target);
        }
      });
    }, {
      threshold: 0.1,
      rootMargin: '0px 0px -50px 0px'
    });

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <Helmet>
        <title>Pinturas Diamante Oaxaca | Pinturas y Recubrimientos</title>
        <meta name="description" content="Pinturas Diamante en Oaxaca: soluciones automotrices, para madera y decorativas. Visita nuestras sucursales y encuentra opciones para tu proyecto." />
        <meta name="keywords" content={keywords} />

        {/* Open Graph */}
        <meta property="og:title" content="Pinturas Diamante Oaxaca | 30 Años de Excelencia" />
        <meta property="og:description" content="Conoce Pinturas Diamante en Oaxaca: soluciones automotrices, para madera y decorativas, con atención en nuestras sucursales." />
        <meta property="og:locale" content="es_MX" />
        <meta property="og:image" content={ogImage} />
        <meta property="og:url" content={`${BUSINESS_INFO.url}/`} />
        <meta property="og:type" content="business.business" />
        <meta name="twitter:title" content="Pinturas Diamante Oaxaca | 30 Años de Excelencia" />
        <meta name="twitter:description" content="Soluciones automotrices, para madera y decorativas. Visita nuestras sucursales en Oaxaca." />

        {/* Canonical */}
        <link rel="canonical" href={`${BUSINESS_INFO.url}/`} />
        
        {/* Estilos de animación de scroll */}
        <style>{`
          @media (prefers-reduced-motion: no-preference) {
            [data-scroll-animate] {
              opacity: 0;
              transform: translateY(20px);
              transition: opacity 0.6s ease-out, transform 0.6s ease-out;
            }
            [data-scroll-animate].scroll-in {
              opacity: 1;
              transform: translateY(0);
            }
          }
        `}</style>
      </Helmet>

      <div className="max-w-7xl mx-auto px-4 py-20" ref={sectionsRef}>
        {/* Hero Section */}
        <div className="mb-24" data-scroll-animate>
          <h1 className="text-6xl lg:text-7xl font-black text-slate-900 tracking-tighter mb-6 leading-none">
            30 Años de <span className="text-blue-600">Excelencia</span> en Pintura
          </h1>
          <p className="text-xl text-slate-600 max-w-2xl font-medium">
            Desde 1996, Pinturas Diamante es sinónimo de calidad, durabilidad y confianza en México.
            Sirviendo a profesionales y empresas con soluciones de recubrimiento de clase mundial.
          </p>
        </div>

        {/* Timeline / History */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-12 mb-24" data-scroll-animate>
          <div className="bg-gradient-to-br from-blue-50 to-blue-100 rounded-3xl p-8">
            <div className="text-5xl font-black text-blue-600 mb-2">30+</div>
            <p className="text-lg font-black text-slate-900 mb-2">Años en el Mercado</p>
            <p className="text-sm text-slate-600">Desde 1996, construyendo confianza y calidad</p>
          </div>
          <div className="bg-gradient-to-br from-emerald-50 to-emerald-100 rounded-3xl p-8">
            <div className="text-5xl font-black text-emerald-600 mb-2">5+</div>
            <p className="text-lg font-black text-slate-900 mb-2">Regiones Servidas</p>
            <p className="text-sm text-slate-600">Cobertura en todo México central y sur</p>
          </div>
          <div className="bg-gradient-to-br from-orange-50 to-orange-100 rounded-3xl p-8">
            <div className="text-5xl font-black text-orange-600 mb-2">66+</div>
            <p className="text-lg font-black text-slate-900 mb-2">Productos</p>
            <p className="text-sm text-slate-600">Soluciones especializadas para cada aplicación</p>
          </div>
        </div>

        <SolutionsOverview />
        <ParallaxBanner />

        {/* Expertise Areas - MOVIDO AL FINAL (antes del CTA) */}
        <div className="mb-24" data-scroll-animate>
          <h2 className="text-4xl font-black text-slate-900 tracking-tighter mb-12">Nuestras Especialidades</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            {expertises.map((exp, i) => (
              <Link
                key={i}
                to={categoryPath(exp.categoryId)}
                className="group bg-slate-50 rounded-3xl p-8 border border-slate-100 hover:border-blue-200 hover:shadow-xl hover:scale-105 transition-all duration-300 cursor-pointer no-underline"
              >
                <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center text-2xl font-black mb-4 group-hover:bg-blue-200 transition-colors">
                  {exp.icon}
                </div>
                <h3 className="text-xl font-black text-slate-900 mb-3 group-hover:text-blue-600 transition-colors">{exp.title}</h3>
                <p className="text-sm text-slate-600 group-hover:text-slate-700 transition-colors">{exp.desc}</p>
                <div className="mt-4 inline-flex items-center text-blue-600 font-bold text-sm opacity-0 group-hover:opacity-100 transition-opacity">
                  Ver Catálogo →
                </div>
              </Link>
            ))}
          </div>
        </div>

        <ParallaxBanner
          src="/img/banner%201.jpg"
          alt="Soluciones de pintura para cada proyecto"
          inverted={false}
        />
<div
  class="fb-like"
  data-share="true"
  data-width="450"
  data-show-faces="true">
</div>
        {/* CTA Section */}
        <div className="bg-gradient-to-r from-blue-600 to-blue-700 rounded-3xl p-12 text-center" data-scroll-animate>
          <h2 className="text-4xl font-black text-white mb-6">¿Necesitas Soluciones de Pintura?</h2>
          <p className="text-lg text-blue-100 mb-8 max-w-2xl mx-auto">
            Contáctanos para conocer nuestras líneas de productos especializados
            y soluciones personalizadas para tu negocio.
          </p>
          <div className="flex gap-4 justify-center flex-wrap">
            <Link
              to={CATALOG_PATH}
              className="px-8 py-4 bg-white text-blue-600 font-black rounded-2xl hover:bg-slate-50 transition-all text-sm uppercase tracking-widest"
            >
              Ver Catálogo
            </Link>
            <Link
              to="/contact"
              className="px-8 py-4 bg-blue-800 text-white font-black rounded-2xl hover:bg-blue-900 transition-all text-sm uppercase tracking-widest"
            >
              Contactar Ahora
            </Link>
          </div>
        </div>
      </div>
    </>
  );
};

// Exportar con React.memo para optimizar re-renders
export default React.memo(AboutComponent);
