export function buildOpenApiSpec(serverUrl = '') {
  const servers = serverUrl
    ? [{ url: serverUrl, description: 'Servidor SCP ENTERPRISE Activo' }]
    : [{ url: '/', description: 'Servidor Actual' }];

  return {
    openapi: '3.0.3',
    info: {
      title: 'SCP ENTERPRISE SaaS API',
      version: '3.0.0',
      description:
        'API REST Empresarial API-First para despachos fiscales, contables y consultores empresariales. Propiedad Intelectual de SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V. Autenticación JWT HS256, contraseñas Argon2id, cifrado AES-256-GCM y licenciamiento vinculado estrictamente a Cliente, RFC, Licencia y Usuario.',
      contact: {
        name: 'SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
        email: 'ventas@sanchezconsulting.mx',
      },
    },
    servers,
    tags: [
      { name: 'Acceso', description: 'Autenticación JWT, Bootstrap Admin, Cambio Obligatorio RFC y Recuperación OTP' },
      { name: 'Clientes y Sucursales', description: 'Arquitectura Multiempresa (SCP-AAAA-CLXXXXXX) y Multisucursal' },
      { name: 'Órdenes y Licencias', description: 'Órdenes de Compra (SCP-OC-AAAA-XXXXXX) y Licencias (SCP-LIC-AAAA-XXXXXX)' },
      { name: 'SAT & Fiscal', description: 'Descarga Masiva CFDI, Validación XML 4.0, CSD, e.Firma, LCO, EFOS Art. 69-B y Riesgo Fiscal' },
      { name: 'Seguridad y APIs', description: 'API Keys Públicas/Privadas, Sesiones JWT, Roles RBAC, Auditoría y Respaldos AES-256' },
      { name: 'Soporte y OTA', description: 'Tickets Empresariales, Configuración Comercial y Actualizaciones Centralizadas Opcional/Obligatoria' },
      { name: 'Panel Maestro y Cliente', description: 'Panel exclusivo admin_sanchez y personalización propia del Rol Cliente' },
      { name: 'Java, Windows y Entregables', description: 'Gestor Automático Java, Dependencias Windows, 4 Instaladores Firmados y 15 Entregables' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'JWT HS256 emitido por /api/v1/auth/login o /api/v1/auth/change-password',
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'API Key pública (scp_pub_*) o privada (scp_sec_*) generada en Seguridad',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string' },
          },
        },
        LoginRequest: {
          type: 'object',
          required: ['username', 'password'],
          properties: {
            username: { type: 'string', example: 'SCP-2026-CL000001' },
            password: { type: 'string', example: 'RFC del cliente en primer acceso' },
          },
        },
        ChangePasswordRequest: {
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string' },
            newPassword: { type: 'string', minLength: 10 },
          },
        },
        PurchaseOrderRequest: {
          type: 'object',
          required: ['razonSocial', 'rfc', 'email', 'planCode'],
          properties: {
            razonSocial: { type: 'string' },
            rfc: { type: 'string', pattern: '^[A-ZÑ&]{3,4}\\d{6}[A-Z0-9]{3}$' },
            regimenFiscal: { type: 'string' },
            email: { type: 'string', format: 'email' },
            telefono: { type: 'string' },
            planCode: { type: 'string', enum: ['BASICO', 'PROFESIONAL', 'DESPACHO_FULL', 'ENTERPRISE'] },
            durationMonths: { type: 'integer', default: 12 },
            paymentMethod: { type: 'string', enum: ['SPEI', 'TRANSFERENCIA', 'TARJETA'] },
            autoApprovePayment: { type: 'boolean', default: false },
          },
        },
        LicenseValidationRequest: {
          type: 'object',
          required: ['licenseId', 'clientId', 'rfc', 'userId'],
          properties: {
            licenseId: { type: 'string', example: 'SCP-LIC-2026-000001' },
            clientId: { type: 'string', example: 'SCP-2026-CL000001' },
            rfc: { type: 'string', example: 'XAXX010101000' },
            userId: { type: 'string', example: 'SCP-2026-CL000001' },
          },
        },
      },
    },
    paths: {
      '/api/v1/openapi.json': {
        get: {
          tags: ['Seguridad y APIs'],
          summary: 'Obtener especificación OpenAPI 3.0.3',
          responses: { '200': { description: 'Documento JSON OpenAPI 3.0.3' } },
        },
      },
      '/api/v1/auth/status': {
        get: {
          tags: ['Acceso'],
          summary: 'Consultar si existe Super Administrador inicializado y postura TLS/Argon2/AES-256',
          responses: { '200': { description: 'Estado de inicialización y seguridad del servidor' } },
        },
      },
      '/api/v1/auth/bootstrap-admin': {
        post: {
          tags: ['Acceso'],
          summary: 'Reclamar Super Administrador en primer arranque (sin contraseña por defecto)',
          responses: { '200': { description: 'Token JWT y usuario Super Admin creado' } },
        },
      },
      '/api/v1/auth/login': {
        post: {
          tags: ['Acceso'],
          summary: 'Autenticar usuario (SCP-AAAA-CLXXXXXX o Staff) con verificación Argon2id',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
          },
          responses: {
            '200': { description: 'JWT emitido (o indicador mustChangePassword=true)' },
            '401': { description: 'Credenciales inválidas' },
          },
        },
      },
      '/api/v1/auth/change-password': {
        post: {
          tags: ['Acceso'],
          security: [{ bearerAuth: [] }],
          summary: 'Cambio obligatorio de contraseña inicial (RFC) o rotación voluntaria',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ChangePasswordRequest' } } },
          },
          responses: { '200': { description: 'Contraseña actualizada y JWT renovado' } },
        },
      },
      '/api/v1/auth/me': {
        get: {
          tags: ['Acceso'],
          security: [{ bearerAuth: [] }],
          summary: 'Perfil del usuario autenticado, empresa, sucursales y licencia vigente',
          responses: { '200': { description: 'Contexto de sesión' } },
        },
      },
      '/api/v1/auth/logout': {
        post: {
          tags: ['Acceso'],
          security: [{ bearerAuth: [] }],
          summary: 'Revocar el token JWT activo en el servidor',
          responses: { '200': { description: 'Sesión revocada' } },
        },
      },
      '/api/v1/companies': {
        get: {
          tags: ['Clientes y Sucursales'],
          security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
          summary: 'Listar empresas clientes (SCP-AAAA-CLXXXXXX)',
          responses: { '200': { description: 'Catálogo multiempresa' } },
        },
        post: {
          tags: ['Clientes y Sucursales'],
          security: [{ bearerAuth: [] }],
          summary: 'Registrar nueva empresa cliente, sucursal matriz y usuario inicial con password=RFC',
          responses: { '200': { description: 'Empresa y usuario creados' } },
        },
      },
      '/api/v1/branches': {
        get: {
          tags: ['Clientes y Sucursales'],
          security: [{ bearerAuth: [] }],
          summary: 'Listar sucursales por empresa',
          responses: { '200': { description: 'Listado multisucursal' } },
        },
        post: {
          tags: ['Clientes y Sucursales'],
          security: [{ bearerAuth: [] }],
          summary: 'Crear sucursal adicional para una empresa',
          responses: { '200': { description: 'Sucursal creada' } },
        },
      },
      '/api/v1/users': {
        get: {
          tags: ['Seguridad y APIs'],
          security: [{ bearerAuth: [] }],
          summary: 'Listar usuarios y matriz de roles RBAC',
          responses: { '200': { description: 'Usuarios multiempresa' } },
        },
        post: {
          tags: ['Seguridad y APIs'],
          security: [{ bearerAuth: [] }],
          summary: 'Crear usuario multiempresa/multisucursal con rol y permisos',
          responses: { '200': { description: 'Usuario creado' } },
        },
      },
      '/api/v1/purchase-orders': {
        get: {
          tags: ['Órdenes y Licencias'],
          security: [{ bearerAuth: [] }],
          summary: 'Listar Órdenes de Compra (SCP-OC-AAAA-XXXXXX)',
          responses: { '200': { description: 'Listado de órdenes' } },
        },
        post: {
          tags: ['Órdenes y Licencias'],
          security: [{ bearerAuth: [] }],
          summary: 'Generar Orden de Compra SCP-OC-AAAA-XXXXXX y aprovisionar cliente SCP-AAAA-CLXXXXXX',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderRequest' } } },
          },
          responses: { '200': { description: 'Orden generada' } },
        },
      },
      '/api/v1/purchase-orders/{folio}/confirm-payment': {
        post: {
          tags: ['Órdenes y Licencias'],
          security: [{ bearerAuth: [] }],
          summary: 'Confirmar pago SPEI de Orden de Compra y emitir licencia SCP-LIC-AAAA-XXXXXX',
          parameters: [{ name: 'folio', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Licencia emitida y vinculada a Cliente/RFC/Licencia/Usuario' } },
        },
      },
      '/api/v1/licenses': {
        get: {
          tags: ['Órdenes y Licencias'],
          security: [{ bearerAuth: [] }],
          summary: 'Listar licencias comerciales emitidas (sin Hardware ID)',
          responses: { '200': { description: 'Listado de licencias' } },
        },
      },
      '/api/v1/licenses/validate': {
        post: {
          tags: ['Órdenes y Licencias'],
          security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
          summary: 'Validar vigencia y firma HMAC de licencia vinculada a Cliente, RFC, Licencia y Usuario',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/LicenseValidationRequest' } } },
          },
          responses: { '200': { description: 'Resultado de validación de licencia' } },
        },
      },
      '/api/v1/sat/certificates/inspect': {
        post: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }],
          summary: 'Inspeccionar, clasificar (e.Firma vs CSD) y registrar certificado SAT (.cer/.key)',
          responses: { '200': { description: 'Metadatos X.509 y estatus de vigencia' } },
        },
      },
      '/api/v1/sat/certificates': {
        get: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }],
          summary: 'Monitoreo de vigencia de certificados e.Firma y CSD registrados',
          responses: { '200': { description: 'Certificados monitoreados' } },
        },
      },
      '/api/v1/sat/xml/validate': {
        post: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
          summary: 'Validación estructural y matemática Anexo 20 CFDI 4.0 de lote XML',
          responses: { '200': { description: 'Resultados por XML con errores críticos y advertencias' } },
        },
      },
      '/api/v1/sat/lco/sync': {
        post: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }],
          summary: 'Sincronizar o importar catálogo oficial LCO del SAT (.txt/.xml/.gz/.zip)',
          responses: { '200': { description: 'Índice LCO actualizado' } },
        },
      },
      '/api/v1/sat/lco/check': {
        get: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
          summary: 'Consultar RFC y NoCertificado en el índice LCO cargado',
          parameters: [
            { name: 'rfc', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'noCertificado', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Estatus LCO y validez de obligaciones' } },
        },
      },
      '/api/v1/sat/efos/sync': {
        post: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }],
          summary: 'Sincronizar o importar Listado Completo Art. 69-B (EFOS) oficial del SAT',
          responses: { '200': { description: 'Índice Art. 69-B actualizado' } },
        },
      },
      '/api/v1/sat/efos/check': {
        post: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
          summary: 'Cruzar uno o varios RFCs contra el listado Art. 69-B (EFOS) del SAT',
          responses: { '200': { description: 'Resultados EFOS por RFC' } },
        },
      },
      '/api/v1/sat/risk/analyze': {
        post: {
          tags: ['SAT & Fiscal'],
          security: [{ bearerAuth: [] }],
          summary: 'Ejecutar matriz real de Riesgo Fiscal (CFDI + EFOS 69-B + LCO + CSD + Cancelados)',
          responses: { '200': { description: 'Exposición MXN y hallazgos fundamentados' } },
        },
      },
      '/api/v1/security/api-keys': {
        get: {
          tags: ['Seguridad y APIs'],
          security: [{ bearerAuth: [] }],
          summary: 'Listar API Keys públicas y privadas',
          responses: { '200': { description: 'Listado de API Keys (sin secreto en texto claro)' } },
        },
        post: {
          tags: ['Seguridad y APIs'],
          security: [{ bearerAuth: [] }],
          summary: 'Generar nueva API Key pública o privada',
          responses: { '200': { description: 'API Key generada (mostrada una sola vez)' } },
        },
      },
      '/api/v1/audit': {
        get: {
          tags: ['Seguridad y APIs'],
          security: [{ bearerAuth: [] }],
          summary: 'Consultar bitácora inmutable de auditoría empresarial',
          responses: { '200': { description: 'Eventos de auditoría' } },
        },
      },
      '/api/v1/backups/export': {
        post: {
          tags: ['Seguridad y APIs'],
          security: [{ bearerAuth: [] }],
          summary: 'Exportar respaldo empresarial cifrado con AES-256-GCM',
          responses: { '200': { description: 'Archivo .scpbak cifrado con SHA-256' } },
        },
      },
      '/api/v1/support/tickets': {
        get: {
          tags: ['Soporte y OTA'],
          security: [{ bearerAuth: [] }],
          summary: 'Listar tickets de soporte empresarial',
          responses: { '200': { description: 'Tickets' } },
        },
        post: {
          tags: ['Soporte y OTA'],
          security: [{ bearerAuth: [] }],
          summary: 'Crear ticket de soporte vinculado a empresa y licencia',
          responses: { '200': { description: 'Ticket creado' } },
        },
      },
      '/api/v1/master-panel/overview': {
        get: {
          tags: ['Panel Maestro y Cliente'],
          security: [{ bearerAuth: [] }],
          summary: 'Panel Maestro exclusivo para usuario admin_sanchez (Licencias, Clientes, Certificados, Bancos, Seguridad, Actualizaciones, Respaldos, Soporte)',
          responses: { '200': { description: 'Resumen consolidado del Panel Maestro' }, '403': { description: 'Solo admin_sanchez' } },
        },
      },
      '/api/v1/my-company/profile': {
        put: {
          tags: ['Panel Maestro y Cliente'],
          security: [{ bearerAuth: [] }],
          summary: 'Actualizar personalización de despacho y logotipos propios del Rol Cliente',
          responses: { '200': { description: 'Personalización guardada' } },
        },
      },
      '/api/v1/java/status': {
        get: {
          tags: ['Java, Windows y Entregables'],
          security: [{ bearerAuth: [] }],
          summary: 'Estado del runtime Java, motor ScpSatCryptoEngine y módulos CFDI/XML/SAT/e.Firma/Masivo/Firma Digital',
          responses: { '200': { description: 'Diagnóstico Java' } },
        },
      },
      '/api/v1/java/action': {
        post: {
          tags: ['Java, Windows y Entregables'],
          security: [{ bearerAuth: [] }],
          summary: 'Ejecutar acción del Gestor Automático Java (detect, install, repair, update, sync)',
          responses: { '200': { description: 'Resultado de operación Java' } },
        },
      },
      '/api/v1/dependencies/status': {
        get: {
          tags: ['Java, Windows y Entregables'],
          security: [{ bearerAuth: [] }],
          summary: 'Validar estado de Java, .NET Runtime, WebView2, Visual C++ Redistributable y Componentes PDF',
          responses: { '200': { description: 'Estado de dependencias automáticas' } },
        },
      },
      '/api/v1/installers/catalog': {
        get: {
          tags: ['Java, Windows y Entregables'],
          security: [{ bearerAuth: [] }],
          summary: 'Catálogo de instaladores Windows firmados (SCP-Cliente/Maestro Win32/Win64 Setup.exe)',
          responses: { '200': { description: 'Lista de instaladores y scripts NSIS/Authenticode' } },
        },
      },
      '/api/v1/updates/backups': {
        get: {
          tags: ['Soporte y OTA'],
          security: [{ bearerAuth: [] }],
          summary: 'Listar respaldos pre-actualización y bitácora de notificaciones Web/Escritorio/Correo',
          responses: { '200': { description: 'Respaldos y notificaciones OTA' } },
        },
      },
      '/api/v1/updates/backup': {
        post: {
          tags: ['Soporte y OTA'],
          security: [{ bearerAuth: [] }],
          summary: 'Crear respaldo automático pre-actualización (exclusivo admin_sanchez)',
          responses: { '200': { description: 'Snapshot creado' } },
        },
      },
      '/api/v1/updates/restore': {
        post: {
          tags: ['Soporte y OTA'],
          security: [{ bearerAuth: [] }],
          summary: 'Restaurar respaldo previo de actualización (exclusivo admin_sanchez)',
          responses: { '200': { description: 'Versión restaurada' } },
        },
      },
      '/api/v1/deliverables': {
        get: {
          tags: ['Java, Windows y Entregables'],
          security: [{ bearerAuth: [] }],
          summary: 'Obtener los 15 entregables obligatorios de arquitectura, flujos, BD, APIs, seguridad y roadmap',
          responses: { '200': { description: '15 entregables en JSON y Markdown' } },
        },
      },
    },
  };
}
