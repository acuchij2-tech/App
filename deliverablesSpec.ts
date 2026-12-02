import fs from 'node:fs';
import path from 'node:path';

export interface DeliverableDocument {
  number: number;
  id: string;
  title: string;
  summary: string;
  contentMarkdown: string;
  diagramMermaid?: string;
}

const DELIVERABLES_LIST: DeliverableDocument[] = [
  {
    number: 1,
    id: 'arquitectura',
    title: '01. Arquitectura Completa (API-First + Web SaaS + Windows 32/64 + Java Engine)',
    summary: 'Topología empresarial multiempresa y multisucursal desacoplada en capas de presentación, API Gateway Express/OpenAPI 3.0, servicios criptográficos Node/Java y persistencia cifrada.',
    diagramMermaid: `flowchart TB
  subgraph Clientes
    WEB["Portal Web SaaS (React/SPA + PWA)"]
    WIN32["SCP-Cliente-Win32-Setup.exe (Electron ia32)"]
    WIN64["SCP-Cliente-Win64-Setup.exe (Electron x64)"]
    MAESTRO["SCP-Maestro-Win32/Win64-Setup.exe (admin_sanchez)"]
  end
  subgraph API["Backend API-First REST (Express + OpenAPI 3.0.3 / TLS 1.3)"]
    AUTH["Auth JWT HS256 + Argon2id + RBAC"]
    SAT["Servicios SAT (SOAP Descarga, LCO, EFOS 69-B, CSD, e.Firma)"]
    JAVA["Gestor Automático Java + ScpSatCryptoEngine.java"]
    OTA["Actualizaciones Centralizadas (Opcional/Obligatoria + Auto-Backup/Restore)"]
    LIC["Motor Comercial (OC + Licencias HMAC Sin Hardware ID)"]
  end
  subgraph Storage["Persistencia & Integraciones"]
    DB[(".scp-data/enterprise-db.json (AES-256-GCM)")]
    SATWS["Web Services Oficiales *.sat.gob.mx"]
    ADOPTIUM["Eclipse Adoptium API v3"]
  end
  WEB & WIN32 & WIN64 & MAESTRO --> AUTH
  AUTH --> SAT & JAVA & OTA & LIC
  SAT --> SATWS
  JAVA --> ADOPTIUM
  AUTH & LIC & SAT --> DB`,
    contentMarkdown: `### 1. Arquitectura General del Sistema SCP ENTERPRISE SaaS
- **Propietario**: SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.
- **Patrón Arquitectónico**: **API-First REST** con contrato OpenAPI 3.0.3 (\`/api/v1/openapi.json\`).
- **Clientes Soportados**:
  - Portal Web SaaS responsivo + PWA offline-ready (IndexedDB).
  - Aplicación Escritorio **Windows 64 bits** (\`SCP-Cliente-Win64-Setup.exe\`, \`SCP-Maestro-Win64-Setup.exe\`).
  - Aplicación Escritorio **Windows 32 bits** (\`SCP-Cliente-Win32-Setup.exe\`, \`SCP-Maestro-Win32-Setup.exe\`).
- **Motor Dual**: Núcleo TypeScript/Node.js + Electron IPC nativo + **Motor Java** (\`java/ScpSatCryptoEngine.java\`) gestionado automáticamente (\`javaManager.ts\`) para CFDI 4.0, XML Anexo 20, SAT, e.Firma, Procesamiento Masivo y Firma Digital.
- **Cero Vínculo a Hardware**: Eliminación total de Hardware ID, Device ID, Fingerprint y archivos \`.req\`. Licenciamiento portable vinculado únicamente a \`Cliente + RFC + Licencia + Usuario\`.`,
  },
  {
    number: 2,
    id: 'base-de-datos',
    title: '02. Diseño de Base de Datos (Multiempresa, Multisucursal y Multiusuario)',
    summary: 'Modelo relacional/documental persistido atómicamente con aislamiento por companyId y branchIds, índices LCO/EFOS y bitácora inmutable.',
    diagramMermaid: `erDiagram
  COMPANIES ||--o{ BRANCHES : "tiene sucursales"
  COMPANIES ||--o{ USERS : "asigna usuarios"
  COMPANIES ||--o{ PURCHASE_ORDERS : "genera"
  COMPANIES ||--o{ LICENSES : "vincula"
  COMPANIES ||--o{ SAT_CERTIFICATES : "custodia cifrados"
  COMPANIES ||--o{ DIGITAL_SIGNATURES : "firma entregables"
  COMPANIES ||--o{ SUPPORT_TICKETS : "abre"
  COMPANIES {
    string id PK
    string clientId UK "SCP-AAAA-CLXXXXXX"
    string rfc UK
    string razonSocial
    string planCode
    json branding "Logos y despacho"
  }
  LICENSES {
    string licenseId PK "SCP-LIC-AAAA-XXXXXX"
    string clientId FK
    string rfc
    string userId
    string signatureHmac
    datetime expiresAt
  }
  USERS {
    string id PK
    string username UK "admin_sanchez o SCP-AAAA-CLXXXXXX"
    string role
    string passwordHash "Argon2id"
    boolean mustChangePassword
  }`,
    contentMarkdown: `### 2. Diseño de Base de Datos (\`enterpriseStore.ts\`)
- **Entidades Core**:
  1. \`companies\`: Empresas cliente (\`SCP-AAAA-CLXXXXXX\`), RFC único, régimen fiscal, plan comercial y objeto \`branding\` para personalización de despacho y logos por el Rol Cliente.
  2. \`branches\`: Sucursales vinculadas por \`companyId\` (\`MATRIZ-01\`, \`SUC-XX\`).
  3. \`users\`: Cuentas multiempresa (\`admin_sanchez\` para Panel Maestro \`SUPER_ADMIN\`; \`SCP-AAAA-CLXXXXXX\` para \`CLIENTE_TITULAR\`; además de \`ADMIN_DESPACHO\`, \`CONTADOR_SENIOR\`, \`AUXILIAR_FISCAL\`, \`AUDITOR\`).
  4. \`purchaseOrders\`: Folios \`SCP-OC-AAAA-XXXXXX\`, método de pago, referencia SPEI y estatus.
  5. \`licenses\`: Folios \`SCP-LIC-AAAA-XXXXXX\`, firma HMAC-SHA256 sobre \`licenseId|clientId|rfc|userId|planCode|expiresAt\`.
  6. \`certificates\`: Certificados \`.cer\` cifrados con **AES-256-GCM** (\`cerEncrypted\`).
  7. \`digitalSignatures\`, \`apiKeys\` (hash SHA-256), \`supportTickets\`, \`auditLogs\`, \`sessions\` (revocación JWT por \`jti\`), \`otpTokens\`, \`commercialConfig\`.
  8. Índices independientes de alto volumen: \`lco-index.json\` y \`efos-69b.json\`.`,
  },
  {
    number: 3,
    id: 'apis-rest',
    title: '03. APIs REST (OpenAPI 3.0.3 Públicas y Privadas)',
    summary: 'Contrato estandarizado bajo /api/v1/* con autenticación JWT Bearer en memoria o X-API-Key con scopes granulares.',
    contentMarkdown: `### 3. Catálogo de Endpoints REST (\`/api/v1/openapi.json\`)
- **Acceso & Sesión**: \`GET /api/v1/auth/status\`, \`POST /api/v1/auth/bootstrap-admin\`, \`POST /api/v1/auth/login\`, \`POST /api/v1/auth/change-password\`, \`POST /api/v1/auth/forgot-password\`, \`POST /api/v1/auth/reset-password-otp\`, \`GET /api/v1/auth/me\`, \`POST /api/v1/auth/logout\`.
- **Panel Maestro (\`admin_sanchez\`)**: \`GET /api/v1/master-panel/overview\`, \`GET/POST /api/v1/companies\`, \`GET/POST /api/v1/purchase-orders\`, \`POST /api/v1/purchase-orders/:folio/confirm-payment\`, \`GET /api/v1/licenses\`, \`POST /api/v1/licenses/:id/status\`, \`PUT /api/v1/commercial-config\`, \`GET/POST /api/v1/security/api-keys\`, \`POST /api/v1/backups/export\`, \`POST /api/v1/updates/publish\`.
- **Rol Cliente (Personalización y Operación)**: \`PUT /api/v1/my-company/profile\`, \`GET/POST /api/v1/branches\`, \`POST /api/v1/licenses/validate\`.
- **SAT, CFDI, LCO, EFOS, Firma Digital**: \`/api/sat/*\`, \`POST /api/v1/sat/certificates/inspect\`, \`POST /api/v1/sat/xml/validate\`, \`POST /api/v1/sat/lco/sync\`, \`GET /api/v1/sat/lco/check\`, \`POST /api/v1/sat/efos/sync\`, \`POST /api/v1/sat/efos/check\`, \`POST /api/v1/sat/risk/analyze\`, \`GET/POST /api/v1/digital-signatures\`.
- **Java, Dependencias y Actualizaciones**: \`GET /api/v1/java/status\`, \`POST /api/v1/java/action\`, \`GET /api/v1/dependencies/status\`, \`GET /api/v1/installers/catalog\`, \`GET /api/v1/updates/backups\`, \`POST /api/v1/updates/backup\`, \`POST /api/v1/updates/restore\`, \`GET /api/v1/deliverables\`.`,
  },
  {
    number: 4,
    id: 'esquema-seguridad',
    title: '04. Esquema de Seguridad (JWT, TLS 1.3, AES-256-GCM, Argon2id, RBAC)',
    summary: 'Controles criptográficos en tránsito y reposo, tokens JWT exclusivamente en memoria JS y separación estricta Panel Maestro vs Rol Cliente.',
    contentMarkdown: `### 4. Controles de Seguridad en Producción (\`enterpriseSecurity.ts\`)
- **Hashing de Contraseñas**: **Argon2id** (\`memorySize=32768 KiB\`, \`iterations=3\`, \`parallelism=1\`, \`hashLength=32\`, sal aleatoria 128-bit).
- **Cifrado en Reposo**: **AES-256-GCM** con IV único de 96 bits y Authentication Tag de 128 bits para certificados \`.cer\` y respaldos \`.scpbak\`.
- **Sesiones & Tokens**: **JWT HS256** almacenado **exclusivamente en memoria JavaScript** (prohibido \`localStorage\`/\`sessionStorage\`) con revocación en servidor por \`jti\`.
- **Transporte**: Cabeceras HSTS (\`Strict-Transport-Security\`), \`X-Content-Type-Options: nosniff\`, \`X-Frame-Options: SAMEORIGIN\`, \`Referrer-Policy: no-referrer\`, TLS 1.3.
- **Control de Acceso (RBAC + Panel Maestro)**:
  - **Panel Maestro (\`admin_sanchez\`)**: Verificación estricta de identidad \`username === 'admin_sanchez' && role === 'SUPER_ADMIN'\` en servidor para Licencias globales, Clientes, Bancos, Seguridad, Actualizaciones, Respaldos y Soporte global.
  - **Rol Cliente (\`CLIENTE_TITULAR\`)**: Bloqueo HTTP 403 en servidor ante intentos de acceso a rutas globales de licencias, usuarios globales, seguridad, respaldos o configuración comercial maestra.`,
  },
  {
    number: 5,
    id: 'flujo-licenciamiento',
    title: '05. Flujo de Licenciamiento (Cliente + RFC + Licencia + Usuario)',
    summary: 'Emisión de orden SCP-OC-AAAA-XXXXXX, confirmación de pago, liberación de licencia SCP-LIC-AAAA-XXXXXX y primer acceso obligatorio con RFC.',
    diagramMermaid: `sequenceDiagram
  actor Master as admin_sanchez (Panel Maestro)
  participant API as Backend SCP API
  actor Cliente as Cliente (SCP-AAAA-CLXXXXXX)
  Master->>API: POST /api/v1/purchase-orders (RFC, Plan, Correo)
  API-->>API: Genera Cliente SCP-AAAA-CLXXXXXX y Orden SCP-OC-AAAA-XXXXXX
  API-->>API: Crea Usuario=SCP-AAAA-CLXXXXXX con PasswordInicial=RFC (Argon2id, mustChangePassword=true)
  Master->>API: POST /api/v1/purchase-orders/:folio/confirm-payment
  API-->>Master: Emite Licencia SCP-LIC-AAAA-XXXXXX (HMAC-SHA256 sobre Cliente+RFC+Licencia+Usuario)
  Cliente->>API: POST /api/v1/auth/login (Usuario=SCP-AAAA-CLXXXXXX, Pass=RFC)
  API-->>Cliente: Token temporal (scope=PASSWORD_CHANGE_REQUIRED)
  Cliente->>API: POST /api/v1/auth/change-password (Nueva contraseña >= 10 chars)
  API-->>Cliente: JWT FULL + Acceso al sistema según plan y licencia vigente`,
    contentMarkdown: `### 5. Ciclo Comercial y Licenciamiento Portátil
1. **Generación de Alta**: Formato \`SCP-AAAA-CLXXXXXX\` para ID Cliente/Usuario y \`SCP-OC-AAAA-XXXXXX\` para Orden de Compra.
2. **Emisión de Licencia**: Al confirmar pago, se genera \`SCP-LIC-AAAA-XXXXXX\` firmada con HMAC-SHA256 vinculada exclusivamente a \`Cliente + RFC + Licencia + Usuario\`.
3. **Primer Acceso Seguro**: La contraseña inicial es el RFC en mayúsculas; el servidor fuerza el cambio obligatorio antes de emitir un JWT con alcance completo.
4. **Portabilidad Total**: El cliente opera indistintamente en Web SaaS, Win32 o Win64 sin ataduras de hardware.`,
  },
  {
    number: 6,
    id: 'flujo-cfdi',
    title: '06. Flujo CFDI (Descarga Masiva, Validación XML 4.0 y Procesamiento)',
    summary: 'Pipeline integral desde la obtención de paquetes ZIP del SAT hasta validación Anexo 20, motor Java, cruce LCO/EFOS y cálculo fiscal ISR/IVA/NIF.',
    diagramMermaid: `flowchart LR
  A["Descarga Masiva SAT / Carga XML"] --> B["Descompresión ZIP y Parseo DOM"]
  B --> C["Validación Anexo 20 + Java ScpSatCryptoEngine"]
  C --> D["Cruce LCO (NoCertificado) y EFOS Art. 69-B"]
  D --> E["Clasificación Fiscal (Cobrado/PPD/Cancelado/Nómina)"]
  E --> F["Motor ISR, IVA, Contabilidad NIF y Entregables PDF Firmados"]`,
    contentMarkdown: `### 6. Flujo Operativo CFDI 4.0 y XML
- Ingesta mediante descarga masiva directa Web Service SAT o carga por lotes de XML.
- Validación dual (TypeScript + Java \`ScpSatCryptoEngine.validateCfdiFile\`) con protección anti-XXE (\`disallow-doctype-decl\`), validación de UUID del Timbre Fiscal Digital, RFC Emisor/Receptor y cuadre matemático Subtotal - Descuento + Traslados - Retenciones = Total.
- Cruce inmediato contra LCO (\`/api/v1/sat/lco/check\`) y EFOS 69-B (\`/api/v1/sat/efos/check\`) para alimentar la Matriz de Riesgo Fiscal.`,
  },
  {
    number: 7,
    id: 'flujo-sat',
    title: '07. Flujo SAT (Descarga Masiva WS, LCO, EFOS 69-B y Validación)',
    summary: 'Protocolo SOAP oficial ante cfdiDescargaMasiva*.clouda.sat.gob.mx y sincronización de padrones oficiales LCO y Artículo 69-B.',
    diagramMermaid: `sequenceDiagram
  participant App as SCP Cliente / Web
  participant SATAuth as Autenticación SAT WS
  participant SATSol as SolicitaDescarga WS
  participant SATVer as VerificaSolicitud WS
  participant SATDesc as DescargaMasiva WS
  App->>SATAuth: SOAP Envelope + Timestamp firmado con e.Firma (XMLDSig)
  SATAuth-->>App: Token SWT WRAP
  App->>SATSol: Solicitud Emitidos/Recibidos + Firma XMLDSig
  SATSol-->>App: IdSolicitud
  App->>SATVer: VerificarEstadoSolicitud(IdSolicitud)
  SATVer-->>App: EstadoSolicitud=3 (Terminada) + IdsPaquetes
  App->>SATDesc: DescargarPaquete(IdPaquete)
  SATDesc-->>App: Paquete ZIP Base64 con XML CFDI`,
    contentMarkdown: `### 7. Integración Completa con Servicios Oficiales del SAT
- **Descarga Masiva CFDI**: Autenticación, Solicitud, Verificación y Descarga de paquetes ZIP vía HTTPS TLS 1.3 directo (Electron nativo o backend proxy).
- **Consulta Estatus CFDI**: Validación en línea de vigencia/cancelación ante \`consultaqr.facturaelectronica.sat.gob.mx\`.
- **Sincronización LCO y EFOS 69-B**: Descarga directa desde servidores oficiales del SAT o importación manual CSV/XML/GZ/ZIP indexada localmente.`,
  },
  {
    number: 8,
    id: 'flujo-efirma',
    title: '08. Flujo e.Firma (Inspección X.509, Descifrado PKCS#8, CSD y Firma Digital)',
    summary: 'Clasificación estricta e.Firma vs CSD, rechazo automático de certificados de prueba local, verificación de paridad .cer/.key y sellado SHA256withRSA.',
    contentMarkdown: `### 8. Flujo Criptográfico de e.Firma y CSD
1. **Inspección X.509 (\`satValidationService.ts\` + \`ScpSatCryptoEngine.inspectCertificate\`)**: Extracción de RFC, CURP, Serie SAT 20 dígitos, vigencia y uso de clave (\`keyUsage\`) para distinguir **e.Firma** vs **CSD**.
2. **Validación de Paridad y Seguridad**: Verificación matemática del módulo RSA entre \`.cer\` y \`.key\` descifrada en memoria; rechazo obligatorio de emisores de prueba no oficiales (\`AC SAT Prueba Local\`).
3. **Custodia y Monitoreo**: Registro de metadatos con \`.cer\` cifrado en **AES-256-GCM** y alertas preventivas de vencimiento (<= 45 días).
4. **Firma Digital de Entregables**: Firmado triple (Despacho + Contribuyente + Contador) y generación de sello SHA-256 verificable.`,
  },
  {
    number: 9,
    id: 'flujo-actualizaciones',
    title: '09. Flujo de Actualizaciones Centralizadas (Opcional/Obligatoria + Auto-Respaldo/Restauración)',
    summary: 'Publicación desde Panel Maestro con respaldo automático previo, notificación multicanal (Correo, Web, Escritorio) y restauración automática ante fallos.',
    diagramMermaid: `flowchart TB
  PUB["admin_sanchez publica vX.Y.Z (Opcional / Obligatoria)"] --> BAK1["Respaldo Automático Servidor (.scp-data/update-backups/)"]
  BAK1 --> NOTIF["Notificaciones: Web + Escritorio (Electron) + Correo (Webhook)"]
  NOTIF --> CLIENT["Cliente Windows/Web detecta Manifiesto + SHA-256"]
  CLIENT --> BAK2["Respaldo Automático Local (userData/ota-backups/)"]
  BAK2 --> APPLY["Descarga + Verificación SHA-256 + Aplicación Atómica"]
  APPLY -- Éxito --> OK["Notificación Escritorio: Versión vX.Y.Z Activa"]
  APPLY -- Error / Hash Inválido --> ROLL["Restauración Automática del Respaldo Previo"]`,
    contentMarkdown: `### 9. Sistema Centralizado de Actualizaciones
- **Tipos**: \`OPCIONAL\` (aviso multicanal con botón de actualización) y \`OBLIGATORIA\` (aplicación automática al arranque en Escritorio y bloqueo/banner prioritario en Web).
- **Respaldo y Restauración Automática**: Tanto el servidor (\`createPreUpdateBackup\` / \`restoreUpdateBackup\`) como Electron (\`createLocalPreUpdateBackup\` / \`restoreLocalBackup\`) guardan snapshot verificado con SHA-256 antes de sobrescribir código y revierten automáticamente si falla la descarga o verificación.
- **Notificaciones**: Canales **Web** (banner global inmediato), **Escritorio** (API nativa \`electron.Notification\`) y **Correo** (envío webhook/SMTP al publicar).`,
  },
  {
    number: 10,
    id: 'flujo-instalacion',
    title: '10. Flujo de Instalación Windows (4 EXEs Firmados + Dependencias Automáticas + Migración)',
    summary: 'Instaladores NSIS firmados con Authenticode SHA-256 para Win32/Win64 Cliente y Maestro con validación e instalación automática de 5 dependencias.',
    diagramMermaid: `flowchart TB
  EXE["SCP-{Cliente|Maestro}-Win{32|64}-Setup.exe (Firmado Authenticode SHA-256)"] --> CHK["Verificar Windows 10/11 + Arquitectura x86/x64"]
  CHK --> MIG["Migración Automática de Datos Previos (%APPDATA%)"]
  MIG --> DEPS["check-windows-deps.ps1: Java, .NET Runtime, WebView2, VC++, PDF"]
  DEPS --> INST["Instalación + Accesos Directos + Clave Auto-Update"]
  INST --> READY["Aplicación Lista (Auto-Actualización y Desinstalación Limpia)"]`,
    contentMarkdown: `### 10. Empaquetado, Firma e Instalación Windows
- **4 Instaladores Generados**:
  - \`SCP-Cliente-Win32-Setup.exe\`
  - \`SCP-Cliente-Win64-Setup.exe\`
  - \`SCP-Maestro-Win32-Setup.exe\`
  - \`SCP-Maestro-Win64-Setup.exe\`
- **Firma Digital**: Authenticode SHA-256 + timestamp RFC3161 (\`build/sign-windows.ps1\` y \`electron-builder\`).
- **Dependencias Automáticas (\`build/check-windows-deps.ps1\`)**: Validación e instalación automática de **Java**, **.NET Runtime**, **WebView2**, **Visual C++ Redistributable** y **Componentes PDF**.
- **Ciclo Completo**: Migración de versiones anteriores, actualización automática OTA y desinstalación automática limpia vía \`build/installer.nsh\`.`,
  },
  {
    number: 11,
    id: 'diagrama-modulos',
    title: '11. Diagrama de Módulos (22 Módulos + Panel Maestro + Rol Cliente)',
    summary: 'Mapa funcional completo de módulos fiscales, empresariales, de plataforma y separación entre admin_sanchez y Rol Cliente.',
    diagramMermaid: `flowchart LR
  subgraph MASTER["Panel Maestro Exclusivo (admin_sanchez)"]
    M1["Licencias"] & M2["Clientes"] & M3["Certificados"] & M4["Bancos / Com. Config"]
    M5["Seguridad y APIs"] & M6["Actualizaciones"] & M7["Respaldos"] & M8["Soporte Global"]
  end
  subgraph CLIENT["Rol Cliente (CLIENTE_TITULAR)"]
    C1["Centro Fiscal SAT / CFDI / XML"]
    C2["e.Firma / CSD / LCO / EFOS / Riesgo"]
    C3["Reportes Propios (ISR/IVA/NIF)"]
    C4["Firma Digital de Entregables"]
    C5["Personalización Despacho y Logos"]
    C6["Certificados Propios"]
  end
  subgraph SYS["Infraestructura Compartida"]
    S1["Gestor Automático Java"]
    S2["Dependencias Windows e Instaladores"]
    S3["15 Entregables y OpenAPI 3.0"]
  end`,
    contentMarkdown: `### 11. Cobertura de los 22 Módulos y Control de Vistas
- **Panel Maestro (\`admin_sanchez\`)**: Licencias, Clientes, Órdenes de Compra, Certificados, Bancos/Configuración Comercial, Seguridad, Actualizaciones, Respaldos, Soporte y Auditoría Global.
- **Rol Cliente (\`CLIENTE_TITULAR\`)**: Operación completa (Centro SAT, CFDI, XML, e.Firma, CSD, LCO, EFOS, Riesgo Fiscal, Firma Digital), Personalización de Despacho, Configuración de Logo, Certificados Propios y Reportes Propios. **Sin acceso** a Licencias globales, Usuarios globales, Seguridad, Respaldos ni Configuración Comercial Maestra.`,
  },
  {
    number: 12,
    id: 'diagrama-integraciones',
    title: '12. Diagrama de Integraciones Externas y Nativas',
    summary: 'Conexiones seguras HTTPS TLS 1.3 con el SAT, Adoptium Java, Electron Desktop IPC, Webhook SMTP y API Keys ERP.',
    diagramMermaid: `flowchart LR
  SCP["SCP ENTERPRISE Core (server.ts)"] -->|SOAP HTTPS + XMLDSig| SAT_DM["SAT Descarga Masiva CFDI"]
  SCP -->|HTTPS Consulta| SAT_QR["SAT Estatus CFDI"]
  SCP -->|HTTPS GZ/XML/CSV| SAT_CAT["SAT LCO & Art. 69-B EFOS"]
  SCP -->|HTTPS API v3 + SHA256| ADOPTIUM["Eclipse Adoptium Java LTS"]
  SCP -->|Webhook HTTPS JSON| EMAIL["Notificaciones Correo / SMTP"]
  SCP -->|REST OpenAPI + X-API-Key| ERP["ERPs Contables Externos"]
  ELECTRON["Electron Win32/Win64"] <-->|IPC Nativo| SCP`,
    contentMarkdown: `### 12. Integraciones de Producción Verificadas
- **SAT México**: Descarga Masiva WS, Consulta Estatus CFDI, LCO y Listado Art. 69-B con validación de dominio estricto \`*.sat.gob.mx\`.
- **Java Runtime (Adoptium Temurin 21)**: Descarga verificada por SHA-256 con lista blanca oficial (\`api.adoptium.net\`).
- **Windows Nativo (Electron + PowerShell + NSIS)**: Notificaciones nativas del sistema operativo, diálogos nativos para \`.cer\`/\`.key\`, verificación de dependencias y firma Authenticode.
- **APIs Públicas y Privadas**: Consumo externo por ERPs mediante llaves \`scp_pub_*\` y \`scp_sec_*\` autenticadas con hash SHA-256.`,
  },
  {
    number: 13,
    id: 'estructura-carpetas',
    title: '13. Estructura de Carpetas del Proyecto',
    summary: 'Organización modular real del repositorio lista para desarrollo, compilación web, compilación Java y empaquetado Windows 32/64.',
    contentMarkdown: `### 13. Estructura Oficial de Carpetas
\`\`\`text
scp-enterprise/
├── server.ts                         # Servidor Express API-First REST + proxy SAT + Vite/Dist
├── enterpriseSecurity.ts             # Argon2id, AES-256-GCM, JWT HS256, HMAC licencias, RBAC
├── enterpriseStore.ts                # Almacenamiento atómico multiempresa/multisucursal y branding
├── satService.ts                     # Cliente SOAP Descarga Masiva CFDI + Consulta Estatus SAT
├── satValidationService.ts           # Validación X.509 (.cer/.key), XML 4.0, LCO, EFOS 69-B, Riesgo
├── javaManager.ts                    # Gestor automático Java (Detectar/Instalar/Reparar/Actualizar/Sincronizar)
├── windowsInstallerEngine.ts         # Validador dependencias Windows y catálogo 4 EXEs Win32/Win64
├── updatePackager.ts                 # Actualizaciones Opcional/Obligatoria, Auto-Backup/Restore, ZIPs
├── openApiSpec.ts                    # Especificación OpenAPI 3.0.3
├── deliverablesSpec.ts               # Generador de los 15 entregables obligatorios y docs/
├── index.html                        # SPA Portal SaaS + Desktop UI (sincronizado con www/index.html)
├── www/index.html                    # Copia sincronizada SHA-256 para Electron y OTA
├── java/
│   ├── ScpSatCryptoEngine.java       # Motor criptográfico/XML Java 17+ (CFDI/XML/SAT/e.Firma/Firma)
│   └── pom.xml                       # Descriptor Maven del motor Java
├── build/
│   ├── installer.nsh                 # Script NSIS: Win10+ check, migración, deps y desinstalación
│   ├── check-windows-deps.ps1        # Validador e instalador automático (Java/.NET/WebView2/VC++/PDF)
│   └── sign-windows.ps1              # Firma digital Authenticode SHA-256 + RFC3161
├── scripts/
│   └── build-windows-editions.mjs    # Generador de los 4 instaladores SCP-{Cliente|Maestro}-Win{32|64}-Setup.exe
├── electron/
│   ├── main.cjs                      # Proceso principal Electron (OTA auto-backup/restore, Desktop Notify)
│   ├── preload.cjs                   # Bridge IPC seguro (contextIsolation=true, sandbox=true)
│   └── edition-config.json           # Configuración de edición/arquitectura compilada
├── docs/
│   └── DOCUMENTACION_ARQUITECTURA_SCP_ENTERPRISE.md
├── .env.example                      # Plantilla de variables de entorno (sin secretos)
└── package.json                      # Scripts dev/start/build/lint y build-win-*
\`\`\``,
  },
  {
    number: 14,
    id: 'roadmap-desarrollo',
    title: '14. Roadmap de Desarrollo y Despliegue a Producción',
    summary: 'Fases ejecutadas y hoja de ruta operativa para liberación comercial, firma EV/Authenticode y monitoreo continuo.',
    contentMarkdown: `### 14. Roadmap Comercial y Operativo
- **Fase 1 — Núcleo Seguridad y Multiempresa (Completado)**: Argon2id, AES-256-GCM, JWT en memoria, licenciamiento \`Cliente + RFC + Licencia + Usuario\`, Panel Maestro \`admin_sanchez\` y Rol Cliente.
- **Fase 2 — Ecosistema Fiscal SAT y Motor Java (Completado)**: Descarga Masiva CFDI, XML Anexo 20, e.Firma/CSD, LCO, EFOS 69-B, Riesgo Fiscal y \`ScpSatCryptoEngine.java\` con gestor automático.
- **Fase 3 — Empaquetado Windows 32/64 y OTA Centralizado (Completado)**: Scripts NSIS con migración/desinstalación, dependencias automáticas, 4 instaladores \`SCP-*-Win*-Setup.exe\`, actualizaciones Opcional/Obligatoria y auto-respaldo/restauración.
- **Fase 4 — Liberación Comercial y Operación Continua**: Configura certificado Authenticode (\`CSC_LINK\`) en el pipeline Windows, variable \`SMTP_WEBHOOK_URL\` para avisos por correo y alta de despachos cliente desde Panel Maestro.`,
  },
  {
    number: 15,
    id: 'codigo-fuente-produccion',
    title: '15. Código Fuente Completo Listo para Producción',
    summary: 'Todos los módulos backend, frontend, Java, NSIS, PowerShell y Electron implementados y verificados en este repositorio sin datos simulados.',
    contentMarkdown: `### 15. Inventario de Código Fuente de Producción Activo
- **Backend TypeScript (\`tsx\` / Node.js)**: \`server.ts\`, \`enterpriseSecurity.ts\`, \`enterpriseStore.ts\`, \`satService.ts\`, \`satValidationService.ts\`, \`javaManager.ts\`, \`windowsInstallerEngine.ts\`, \`updatePackager.ts\`, \`openApiSpec.ts\`, \`deliverablesSpec.ts\`.
- **Motor Java**: \`java/ScpSatCryptoEngine.java\` + \`java/pom.xml\`.
- **Instaladores & Dependencias Windows**: \`scripts/build-windows-editions.mjs\`, \`build/installer.nsh\`, \`build/check-windows-deps.ps1\`, \`build/sign-windows.ps1\`.
- **Desktop Electron**: \`electron/main.cjs\`, \`electron/preload.cjs\`.
- **Frontend Portal SaaS**: \`index.html\` (sincronizado a \`www/index.html\`).`,
  },
];

export function getAllDeliverables(): DeliverableDocument[] {
  return DELIVERABLES_LIST;
}

export function buildFullDeliverablesMarkdown(): string {
  const header = [
    '# SCP ENTERPRISE SaaS — DOCUMENTACIÓN DE ARQUITECTURA Y 15 ENTREGABLES OBLIGATORIOS',
    '**Product Owner:** SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
    `**Generado:** ${new Date().toISOString()}`,
    '',
    '---',
    '',
  ];

  const sections = DELIVERABLES_LIST.flatMap((d) => {
    const out = [`## ${d.title}`, '', d.summary, '', d.contentMarkdown, ''];
    if (d.diagramMermaid) {
      out.push('```mermaid', d.diagramMermaid, '```', '');
    }
    out.push('---', '');
    return out;
  });

  return [...header, ...sections].join('\n');
}

export function writeDeliverablesDocumentationFile(): string {
  const docsDir = path.resolve(process.cwd(), 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  const target = path.resolve(docsDir, 'DOCUMENTACION_ARQUITECTURA_SCP_ENTERPRISE.md');
  fs.writeFileSync(target, buildFullDeliverablesMarkdown(), 'utf8');
  return target;
}
