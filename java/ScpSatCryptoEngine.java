package com.sanchezconsulting.scp;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/**
 * SCP ENTERPRISE SaaS - Motor Criptografico y Fiscal Java (CFDI 4.0, XML, SAT, e.Firma, Firma Digital)
 * Propiedad de SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.
 */
public final class ScpSatCryptoEngine {

  private static final Pattern RFC_PATTERN = Pattern.compile("^[A-ZÑ&]{3,4}\\d{6}[A-Z0-9]{3}$");
  private static final Pattern UUID_PATTERN = Pattern.compile(
      "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");

  private ScpSatCryptoEngine() {}

  public static void main(String[] args) {
    if (args.length == 0) {
      printCapabilitiesJson();
      return;
    }

    String command = args[0].trim().toLowerCase(Locale.ROOT);
    try {
      switch (command) {
        case "capabilities":
          printCapabilitiesJson();
          break;
        case "validate-cfdi":
          if (args.length < 2) {
            throw new IllegalArgumentException("Uso: validate-cfdi <ruta-xml>");
          }
          System.out.println(validateCfdiFile(Path.of(args[1])));
          break;
        case "batch-xml":
          if (args.length < 2) {
            throw new IllegalArgumentException("Uso: batch-xml <directorio-xml>");
          }
          System.out.println(validateBatchDirectory(Path.of(args[1])));
          break;
        case "inspect-cert":
          if (args.length < 2) {
            throw new IllegalArgumentException("Uso: inspect-cert <ruta-cer>");
          }
          System.out.println(inspectCertificate(Path.of(args[1])));
          break;
        case "sign-digest":
          if (args.length < 3) {
            throw new IllegalArgumentException("Uso: sign-digest <ruta-pkcs8-der> <texto-cadena>");
          }
          System.out.println(signCadenaOriginal(Path.of(args[1]), args[2]));
          break;
        default:
          throw new IllegalArgumentException("Subcomando no reconocido: " + command);
      }
    } catch (Exception ex) {
      System.err.println("{\"ok\":false,\"error\":\"" + escapeJson(ex.getMessage()) + "\"}");
      System.exit(1);
    }
  }

  private static void printCapabilitiesJson() {
    String jvm = System.getProperty("java.version", "unknown");
    String vendor = System.getProperty("java.vendor", "unknown");
    String arch = System.getProperty("os.arch", "unknown");
    System.out.println(
        "{"
            + "\"ok\":true,"
            + "\"engine\":\"ScpSatCryptoEngine\","
            + "\"version\":\"3.0.0\","
            + "\"javaVersion\":\"" + escapeJson(jvm) + "\","
            + "\"javaVendor\":\"" + escapeJson(vendor) + "\","
            + "\"arch\":\"" + escapeJson(arch) + "\","
            + "\"modules\":[\"CFDI\",\"XML\",\"SAT\",\"e.Firma\",\"Procesamiento masivo\",\"Firma digital\"]"
            + "}");
  }

  public static String validateCfdiFile(Path xmlPath) throws Exception {
    byte[] xmlBytes = Files.readAllBytes(xmlPath);
    DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
    dbf.setNamespaceAware(true);
    dbf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
    dbf.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
    dbf.setFeature("http://xml.org/sax/features/external-general-entities", false);
    dbf.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
    dbf.setXIncludeAware(false);
    dbf.setExpandEntityReferences(false);

    DocumentBuilder builder = dbf.newDocumentBuilder();
    Document doc = builder.parse(new ByteArrayInputStream(xmlBytes));
    Element root = doc.getDocumentElement();

    String version = root.getAttribute("Version");
    String total = root.getAttribute("Total");
    String subtotal = root.getAttribute("SubTotal");
    String fecha = root.getAttribute("Fecha");
    String noCert = root.getAttribute("NoCertificado");

    String rfcEmisor = firstAttr(doc, "Emisor", "Rfc").toUpperCase(Locale.ROOT);
    String rfcReceptor = firstAttr(doc, "Receptor", "Rfc").toUpperCase(Locale.ROOT);
    String uuid = firstAttr(doc, "TimbreFiscalDigital", "UUID");

    List<String> errors = new ArrayList<>();
    if (!"4.0".equals(version) && !"3.3".equals(version)) {
      errors.add("Version CFDI invalida: " + version);
    }
    if (!RFC_PATTERN.matcher(rfcEmisor).matches()) {
      errors.add("RFC Emisor invalido: " + rfcEmisor);
    }
    if (!RFC_PATTERN.matcher(rfcReceptor).matches()) {
      errors.add("RFC Receptor invalido: " + rfcReceptor);
    }
    if (uuid.isEmpty() || !UUID_PATTERN.matcher(uuid).matches()) {
      errors.add("TimbreFiscalDigital UUID faltante o invalido");
    }

    String sha256 = sha256Hex(xmlBytes);
    boolean valid = errors.isEmpty();

    return "{"
        + "\"ok\":true,"
        + "\"valid\":" + valid + ","
        + "\"fileName\":\"" + escapeJson(xmlPath.getFileName().toString()) + "\","
        + "\"version\":\"" + escapeJson(version) + "\","
        + "\"uuid\":\"" + escapeJson(uuid) + "\","
        + "\"fecha\":\"" + escapeJson(fecha) + "\","
        + "\"noCertificado\":\"" + escapeJson(noCert) + "\","
        + "\"rfcEmisor\":\"" + escapeJson(rfcEmisor) + "\","
        + "\"rfcReceptor\":\"" + escapeJson(rfcReceptor) + "\","
        + "\"subTotal\":\"" + escapeJson(subtotal) + "\","
        + "\"total\":\"" + escapeJson(total) + "\","
        + "\"sha256\":\"" + sha256 + "\","
        + "\"errorsCount\":" + errors.size()
        + "}";
  }

  public static String validateBatchDirectory(Path dirPath) throws Exception {
    File folder = dirPath.toFile();
    if (!folder.isDirectory()) {
      throw new IllegalArgumentException("Directorio XML no encontrado: " + dirPath);
    }
    File[] files = folder.listFiles((d, name) -> name.toLowerCase(Locale.ROOT).endsWith(".xml"));
    int total = files == null ? 0 : files.length;
    int validCount = 0;
    int invalidCount = 0;
    if (files != null) {
      for (File f : files) {
        String res = validateCfdiFile(f.toPath());
        if (res.contains("\"valid\":true")) {
          validCount++;
        } else {
          invalidCount++;
        }
      }
    }
    return "{"
        + "\"ok\":true,"
        + "\"processed\":" + total + ","
        + "\"valid\":" + validCount + ","
        + "\"invalid\":" + invalidCount + ","
        + "\"timestamp\":\"" + Instant.now().toString() + "\""
        + "}";
  }

  public static String inspectCertificate(Path cerPath) throws Exception {
    byte[] cerDer = Files.readAllBytes(cerPath);
    CertificateFactory cf = CertificateFactory.getInstance("X.509");
    X509Certificate cert = (X509Certificate) cf.generateCertificate(new ByteArrayInputStream(cerDer));
    String subject = cert.getSubjectX500Principal().getName();
    String issuer = cert.getIssuerX500Principal().getName();
    String serialHex = cert.getSerialNumber().toString(16).toUpperCase(Locale.ROOT);
    boolean[] keyUsage = cert.getKeyUsage();
    boolean isEfirma = keyUsage != null && keyUsage.length > 4 && keyUsage[0] && keyUsage[4];
    String kind = isEfirma ? "EFIRMA" : "CSD";
    String rfc = extractRfcFromDn(subject);
    PublicKey pubKey = cert.getPublicKey();

    return "{"
        + "\"ok\":true,"
        + "\"kind\":\"" + kind + "\","
        + "\"rfc\":\"" + escapeJson(rfc) + "\","
        + "\"serialHex\":\"" + escapeJson(serialHex) + "\","
        + "\"algorithm\":\"" + escapeJson(pubKey.getAlgorithm()) + "\","
        + "\"validFrom\":\"" + cert.getNotBefore().toInstant().toString() + "\","
        + "\"validTo\":\"" + cert.getNotAfter().toInstant().toString() + "\","
        + "\"issuer\":\"" + escapeJson(issuer) + "\","
        + "\"sha256\":\"" + sha256Hex(cerDer) + "\""
        + "}";
  }

  public static String signCadenaOriginal(Path pkcs8KeyPath, String cadenaOriginal) throws Exception {
    byte[] keyBytes = Files.readAllBytes(pkcs8KeyPath);
    PKCS8EncodedKeySpec spec = new PKCS8EncodedKeySpec(keyBytes);
    KeyFactory kf = KeyFactory.getInstance("RSA");
    PrivateKey privateKey = kf.generatePrivate(spec);

    Signature signature = Signature.getInstance("SHA256withRSA");
    signature.initSign(privateKey);
    signature.update(cadenaOriginal.getBytes(StandardCharsets.UTF_8));
    byte[] sigBytes = signature.sign();
    String selloB64 = Base64.getEncoder().encodeToString(sigBytes);

    return "{"
        + "\"ok\":true,"
        + "\"algorithm\":\"SHA256withRSA\","
        + "\"digestSha256\":\"" + sha256Hex(cadenaOriginal.getBytes(StandardCharsets.UTF_8)) + "\","
        + "\"selloBase64\":\"" + escapeJson(selloB64) + "\""
        + "}";
  }

  private static String firstAttr(Document doc, String localName, String attr) {
    NodeList list = doc.getElementsByTagNameNS("*", localName);
    if (list.getLength() == 0) {
      list = doc.getElementsByTagName("cfdi:" + localName);
    }
    if (list.getLength() == 0) {
      list = doc.getElementsByTagName("tfd:" + localName);
    }
    if (list.getLength() > 0 && list.item(0) instanceof Element) {
      return ((Element) list.item(0)).getAttribute(attr);
    }
    return "";
  }

  private static String extractRfcFromDn(String dn) {
    Matcher m = Pattern.compile("([A-ZÑ&]{3,4}\\d{6}[A-Z0-9]{3})").matcher(dn.toUpperCase(Locale.ROOT));
    return m.find() ? m.group(1) : "";
  }

  private static String sha256Hex(byte[] data) throws Exception {
    MessageDigest md = MessageDigest.getInstance("SHA-256");
    byte[] digest = md.digest(data);
    StringBuilder sb = new StringBuilder(digest.length * 2);
    for (byte b : digest) {
      sb.append(String.format("%02x", b));
    }
    return sb.toString();
  }

  private static String escapeJson(String s) {
    if (s == null) return "";
    return s.replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("\r", "\\r")
        .replace("\n", "\\n");
  }
}
