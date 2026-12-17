/**
 * Pure TypeScript ASN.1 / X.509 Certificate / PKCS#7 Digital Signature Parser & Integrity Verifier for PDF
 * Runs 100% offline in the browser using native WebCrypto SHA-256 / SHA-1 digest verification
 * against the embedded PKCS#7 messageDigest attribute (ISO 32000), plus @cantoo/pdf-lib decryption
 * for password-protected /adbe.x509.rsa_sha1 e-Aadhaar signatures.
 */
import {
  PDFDocument as CantooPdfDocument,
  PDFDict,
  PDFName,
  PDFString,
  PDFHexString,
  PDFArray,
} from "@cantoo/pdf-lib";

export interface CertificateInfo {
  subject: string;
  issuer: string;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  algo: string;
}

export interface PdfSignature {
  signerName: string;
  signingTime: string;
  reason: string;
  location: string;
  subFilter: string;
  isTampered: boolean;
  isValid: boolean;
  digestVerified: boolean;
  byteRangeCoversFile: boolean;
  hashAlgorithm: string;
  computedDigestHex: string;
  embeddedDigestHex: string;
  certificate: CertificateInfo | null;
  certChain: string[];
  byteRange: number[];
}

const ASN1_TAGS = {
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OBJECT_IDENTIFIER: 0x06,
  SEQUENCE: 0x30,
  SET: 0x31,
  PRINTABLE_STRING: 0x13,
  T61_STRING: 0x14,
  IA5_STRING: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  UTF8_STRING: 0x0c,
};

interface Asn1Node {
  tag: number;
  length: number;
  value: Uint8Array | Asn1Node[];
}

function parseAsn1(bytes: Uint8Array, start = 0): { node: Asn1Node; next: number } {
  let idx = start;
  if (idx >= bytes.length) {
    throw new Error("Unexpected end of ASN.1 data");
  }
  const tag = bytes[idx++];
  let len = bytes[idx++];

  // Indefinite length (BER 0x80)
  if (len === 0x80) {
    const children: Asn1Node[] = [];
    while (idx + 1 < bytes.length && !(bytes[idx] === 0x00 && bytes[idx + 1] === 0x00)) {
      try {
        const { node: child, next } = parseAsn1(bytes, idx);
        if (next <= idx) break;
        children.push(child);
        idx = next;
      } catch {
        break;
      }
    }
    const endIdx = idx + 2 <= bytes.length ? idx + 2 : bytes.length;
    return {
      node: { tag, length: endIdx - start, value: children },
      next: endIdx,
    };
  }

  if (len & 0x80) {
    const lenBytes = len & 0x7f;
    len = 0;
    for (let i = 0; i < lenBytes && idx < bytes.length; i++) {
      len = (len << 8) | bytes[idx++];
    }
  }

  const valueEnd = Math.min(idx + len, bytes.length);
  const rawValue = bytes.subarray(idx, valueEnd);

  let value: Uint8Array | Asn1Node[];
  if (tag === ASN1_TAGS.SEQUENCE || tag === ASN1_TAGS.SET || (tag & 0x20)) {
    const children: Asn1Node[] = [];
    let childIdx = idx;
    while (childIdx < valueEnd && childIdx < bytes.length) {
      try {
        const { node: child, next } = parseAsn1(bytes, childIdx);
        if (next <= childIdx) break;
        children.push(child);
        childIdx = next;
      } catch {
        break;
      }
    }
    value = children;
  } else {
    value = rawValue;
  }

  return {
    node: { tag, length: len, value },
    next: valueEnd,
  };
}

function oidToString(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  const parts: number[] = [];
  const first = bytes[0];
  parts.push(Math.floor(first / 40));
  parts.push(first % 40);

  let val = 0;
  for (let i = 1; i < bytes.length; i++) {
    const b = bytes[i];
    val = (val << 7) | (b & 0x7f);
    if (!(b & 0x80)) {
      parts.push(val);
      val = 0;
    }
  }
  return parts.join(".");
}

const OID_MAP: Record<string, string> = {
  "2.5.4.3": "CN",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.9": "STREET",
  "2.5.4.42": "GivenName",
  "2.5.4.4": "Surname",
  "1.2.840.113549.1.1.1": "RSA Encryption",
  "1.2.840.113549.1.1.11": "SHA256withRSA",
  "1.2.840.113549.1.1.12": "SHA384withRSA",
  "1.2.840.113549.1.1.13": "SHA512withRSA",
  "1.2.840.113549.1.1.5": "SHA1withRSA",
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
  "1.3.14.3.2.26": "SHA-1",
};

const MESSAGE_DIGEST_OID = "1.2.840.113549.1.9.4";
const SIGNING_TIME_OID = "1.2.840.113549.1.9.5";

function asn1String(node: Asn1Node): string {
  if (node.value instanceof Uint8Array) {
    return new TextDecoder().decode(node.value).replace(/[^\x20-\x7E\s\u0900-\u097F]/g, "").trim();
  }
  return "";
}

function bytesToHex(bytes: Uint8Array, sep = ":"): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join(sep);
}

function parseDn(node: Asn1Node): string {
  const parts: string[] = [];

  const collectDnParts = (curr: Asn1Node) => {
    if (curr.tag === ASN1_TAGS.SEQUENCE && Array.isArray(curr.value) && curr.value.length === 2) {
      const keyNode = curr.value[0];
      const valNode = curr.value[1];
      if (keyNode.tag === ASN1_TAGS.OBJECT_IDENTIFIER && keyNode.value instanceof Uint8Array) {
        const oid = oidToString(keyNode.value);
        const name = OID_MAP[oid] || oid;
        const valStr = asn1String(valNode);
        if (valStr) {
          parts.push(`${name}=${valStr}`);
        }
      }
    }
    if (Array.isArray(curr.value)) {
      curr.value.forEach(collectDnParts);
    }
  };

  collectDnParts(node);
  return parts.reverse().join(", ");
}

export function formatPdfDateToAdobeIst(rawPdfDate: string): string {
  if (!rawPdfDate) return "";
  const cleaned = rawPdfDate.replace(/^D:/i, "").trim();
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(.*)$/.exec(cleaned);
  if (!m) return "";
  const [, year, month, day, hour, min, sec, tzRaw] = m;
  const tzClean = (tzRaw || "").replace(/\\/g, "").trim();
  if (/^\+05'?30'?$/.test(tzClean) || /IST/i.test(tzClean)) {
    return `${year}.${month}.${day} ${hour}:${min}:${sec} IST`;
  }
  if (tzClean === "Z" || tzClean === "" || /^[-+]\d{2}'?\d{2}'?$/.test(tzClean)) {
    // Convert UTC / offset to IST (+05:30) for standard Indian Adobe Reader display
    let offsetMinutes = 0;
    const tzMatch = /^([+-])(\d{2})'?(\d{2})'?$/.exec(tzClean);
    if (tzMatch) {
      const sign = tzMatch[1] === "-" ? -1 : 1;
      offsetMinutes = sign * (parseInt(tzMatch[2], 10) * 60 + parseInt(tzMatch[3], 10));
    }
    const utcMs = Date.UTC(+year, +month - 1, +day, +hour, +min, +sec) - offsetMinutes * 60 * 1000;
    if (!Number.isNaN(utcMs)) {
      const ist = new Date(utcMs + 5.5 * 60 * 60 * 1000);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${ist.getUTCFullYear()}.${pad(ist.getUTCMonth() + 1)}.${pad(ist.getUTCDate())} ${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())} IST`;
    }
  }
  return `${year}.${month}.${day} ${hour}:${min}:${sec}${tzClean ? ` ${tzClean}` : " IST"}`;
}

function parseAsn1Time(node: Asn1Node): string {
  if (!(node.value instanceof Uint8Array)) return "Unknown";
  const str = new TextDecoder().decode(node.value);
  if (str.length >= 12) {
    const isGeneralized = node.tag === ASN1_TAGS.GENERALIZED_TIME;
    const year = isGeneralized ? str.substring(0, 4) : "20" + str.substring(0, 2);
    const offset = isGeneralized ? 4 : 2;
    const month = str.substring(offset, offset + 2);
    const day = str.substring(offset + 2, offset + 4);
    const hour = str.substring(offset + 4, offset + 6);
    const min = str.substring(offset + 6, offset + 8);
    const sec = str.substring(offset + 8, offset + 10);
    // Convert UTC to IST (+05:30) matching Adobe Acrobat Reader on Indian e-Aadhaar
    const utcDate = new Date(Date.UTC(+year, +month - 1, +day, +hour, +min, +sec));
    if (!Number.isNaN(utcDate.getTime())) {
      const istMs = utcDate.getTime() + 5.5 * 60 * 60 * 1000;
      const ist = new Date(istMs);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${ist.getUTCFullYear()}.${pad(ist.getUTCMonth() + 1)}.${pad(ist.getUTCDate())} ${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())} IST`;
    }
    return `${year}.${month}.${day} ${hour}:${min}:${sec} UTC`;
  }
  return str;
}

function findAttributeValueByOid(node: Asn1Node, targetOid: string): Asn1Node | null {
  if (node.tag === ASN1_TAGS.SEQUENCE && Array.isArray(node.value) && node.value.length >= 2) {
    const first = node.value[0];
    if (first.tag === ASN1_TAGS.OBJECT_IDENTIFIER && first.value instanceof Uint8Array) {
      if (oidToString(first.value) === targetOid) {
        const valContainer = node.value[1];
        if (Array.isArray(valContainer.value) && valContainer.value.length > 0) {
          return valContainer.value[0];
        }
        return valContainer;
      }
    }
  }
  if (Array.isArray(node.value)) {
    for (const child of node.value) {
      const found = findAttributeValueByOid(child, targetOid);
      if (found) return found;
    }
  }
  return null;
}

function parseCertificate(certNode: Asn1Node): CertificateInfo | null {
  try {
    if (!Array.isArray(certNode.value) || certNode.value.length < 1) return null;
    let tbsCert = certNode.value[0];
    if (tbsCert.tag !== ASN1_TAGS.SEQUENCE && Array.isArray(certNode.value)) {
      tbsCert = certNode.value.find((n) => n.tag === ASN1_TAGS.SEQUENCE) || tbsCert;
    }
    if (!Array.isArray(tbsCert.value)) return null;

    const serialNode = tbsCert.value.find((n) => n.tag === ASN1_TAGS.INTEGER);
    const serialNum =
      serialNode && serialNode.value instanceof Uint8Array ? bytesToHex(serialNode.value) : "Unknown";

    let issuer = "Unknown Issuer";
    let subject = "Unknown Signer";
    let validFrom = "Unknown";
    let validTo = "Unknown";
    let algo = "SHA256withRSA";

    const validityNode = tbsCert.value.find((n) => {
      if (n.tag === ASN1_TAGS.SEQUENCE && Array.isArray(n.value) && n.value.length >= 2) {
        return n.value[0].tag === ASN1_TAGS.UTC_TIME || n.value[0].tag === ASN1_TAGS.GENERALIZED_TIME;
      }
      return false;
    });

    if (validityNode && Array.isArray(validityNode.value)) {
      validFrom = parseAsn1Time(validityNode.value[0]);
      validTo = parseAsn1Time(validityNode.value[1]);
    }

    const dnNodes = tbsCert.value.filter(
      (n) =>
        (n.tag === ASN1_TAGS.SEQUENCE || n.tag === ASN1_TAGS.SET) &&
        Array.isArray(n.value) &&
        n.value.some((child) => child.tag === ASN1_TAGS.SET)
    );

    if (dnNodes.length >= 2) {
      issuer = parseDn(dnNodes[0]);
      subject = parseDn(dnNodes[1]);
    } else if (dnNodes.length === 1) {
      subject = parseDn(dnNodes[0]);
    }

    const algoNode = tbsCert.value.find(
      (n) =>
        n.tag === ASN1_TAGS.SEQUENCE &&
        Array.isArray(n.value) &&
        n.value.some((child) => child.tag === ASN1_TAGS.OBJECT_IDENTIFIER)
    );
    if (algoNode && Array.isArray(algoNode.value)) {
      const oidNode = algoNode.value.find((c) => c.tag === ASN1_TAGS.OBJECT_IDENTIFIER);
      if (oidNode && oidNode.value instanceof Uint8Array) {
        const oidStr = oidToString(oidNode.value);
        algo = OID_MAP[oidStr] || oidStr;
      }
    }

    return { subject, issuer, serialNumber: serialNum, validFrom, validTo, algo };
  } catch (err) {
    console.error("Failed to parse X509 certificate:", err);
    return null;
  }
}

interface DecryptedSigDictMeta {
  signingTime: string;
  signerName: string;
  reason: string;
  location: string;
  subFilter: string;
  certificate: CertificateInfo | null;
  certChain: string[];
}

function pdfStringObjToBytes(obj: unknown): Uint8Array | null {
  if (obj instanceof PDFHexString || obj instanceof PDFString) {
    try {
      return obj.asBytes();
    } catch {
      return null;
    }
  }
  return null;
}

function pdfStringObjToText(obj: unknown): string {
  if (obj instanceof PDFHexString || obj instanceof PDFString) {
    try {
      return obj.decodeText().replace(/[^\x20-\x7E]/g, " ").trim();
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Uses @cantoo/pdf-lib to decrypt password-protected PDF /Sig dictionaries and extract
 * the authentic X.509 /Cert chain (e.g. "DS UNIQUE IDENTIFICATION AUTHORITY OF INDIA 03")
 * and real /M signing timestamp for /adbe.x509.rsa_sha1 e-Aadhaar PDFs.
 */
async function extractDecryptedSigDictionaries(
  pdfBytes: Uint8Array,
  password?: string
): Promise<DecryptedSigDictMeta[]> {
  const results: DecryptedSigDictMeta[] = [];
  try {
    let doc: Awaited<ReturnType<typeof CantooPdfDocument.load>>;
    try {
      doc = await CantooPdfDocument.load(pdfBytes.slice(), {
        password: password ?? "",
      });
    } catch {
      doc = await CantooPdfDocument.load(pdfBytes.slice(), {
        ignoreEncryption: true,
        ...(password !== undefined ? { password } : {}),
      });
    }
    const objects = doc.context.enumerateIndirectObjects();
    for (const [, obj] of objects) {
      if (!(obj instanceof PDFDict)) continue;
      const typeVal = obj.get(PDFName.of("Type"))?.toString();
      const hasByteRange = obj.has(PDFName.of("ByteRange"));
      if (typeVal !== "/Sig" && !hasByteRange) continue;

      const mRaw = pdfStringObjToText(obj.get(PDFName.of("M")));
      const signingTime = mRaw ? formatPdfDateToAdobeIst(mRaw) : "";
      const nameRaw = pdfStringObjToText(obj.get(PDFName.of("Name")));
      const reason = pdfStringObjToText(obj.get(PDFName.of("Reason")));
      const location = pdfStringObjToText(obj.get(PDFName.of("Location")));
      const subFilter = obj.get(PDFName.of("SubFilter"))?.toString() || "";

      // Extract X.509 certificate(s) from /Cert (single string or array of strings)
      let certObj = obj.get(PDFName.of("Cert"));
      if (certObj) {
        certObj = doc.context.lookup(certObj);
      }
      const rawCertBlobs: Uint8Array[] = [];
      if (certObj instanceof PDFArray) {
        for (let i = 0; i < certObj.size(); i++) {
          const item = doc.context.lookup(certObj.get(i));
          const b = pdfStringObjToBytes(item);
          if (b && b.length > 64) rawCertBlobs.push(b);
        }
      } else if (certObj) {
        const b = pdfStringObjToBytes(certObj);
        if (b && b.length > 64) rawCertBlobs.push(b);
      }

      const parsedCerts: CertificateInfo[] = [];
      for (const blob of rawCertBlobs) {
        try {
          const { node } = parseAsn1(blob);
          const parsed = parseCertificate(node);
          if (parsed) parsedCerts.push(parsed);
        } catch {
          // ignore malformed cert entry
        }
      }

      let certificate: CertificateInfo | null = null;
      let signerName = nameRaw;
      const certChain: string[] = [];

      if (parsedCerts.length > 0) {
        const endEntity =
          parsedCerts.find((c) => c.subject !== c.issuer && !/Root CA|Sub-CA/i.test(c.subject)) ||
          parsedCerts[0];
        certificate = endEntity;
        const cnMatch = endEntity.subject.match(/CN=([^,]+)/);
        if (cnMatch?.[1]) {
          signerName = cnMatch[1].trim();
        }
        parsedCerts.forEach((parsed, idx) => {
          const role =
            parsed === endEntity
              ? "End-Entity Signer"
              : parsed.subject === parsed.issuer
              ? "Root CA"
              : idx === parsedCerts.length - 1
              ? "Issuing CA"
              : "Intermediate CA";
          certChain.push(`${role}: ${parsed.subject} (Issued by: ${parsed.issuer})`);
        });
      }

      results.push({
        signingTime,
        signerName,
        reason,
        location,
        subFilter,
        certificate,
        certChain,
      });
    }
  } catch {
    // Fallback gracefully to raw byte parser if encrypted without password
  }
  return results;
}

export async function detectPdfSignatures(
  pdfBytes: Uint8Array,
  password?: string
): Promise<PdfSignature[]> {
  const decryptedSigs = await extractDecryptedSigDictionaries(pdfBytes, password);
  const decoder = new TextDecoder("latin1");
  const pdfText = decoder.decode(pdfBytes);
  const signatures: PdfSignature[] = [];

  const byteRangeRegex = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let match: RegExpExecArray | null;
  let sigIdx = 0;

  while ((match = byteRangeRegex.exec(pdfText)) !== null) {
    const decryptedMeta = decryptedSigs[sigIdx] || null;
    sigIdx++;
    const start1 = parseInt(match[1], 10);
    const len1 = parseInt(match[2], 10);
    const start2 = parseInt(match[3], 10);
    const len2 = parseInt(match[4], 10);

    if (
      !Number.isSafeInteger(start1) ||
      !Number.isSafeInteger(len1) ||
      !Number.isSafeInteger(start2) ||
      !Number.isSafeInteger(len2) ||
      start1 < 0 ||
      len1 < 0 ||
      len2 < 0 ||
      start2 < start1 + len1 ||
      !Number.isSafeInteger(start1 + len1) ||
      !Number.isSafeInteger(start2 + len2) ||
      start1 + len1 > pdfBytes.length ||
      start2 + len2 > pdfBytes.length
    ) {
      continue;
    }

    const byteRange = [start1, len1, start2, len2];
    const byteRangeCoversFile = start1 === 0 && start2 + len2 >= pdfBytes.length - 16;

    // Extract /M (signing date), /Reason, /Location, /SubFilter from local PDF dictionary
    let dictSigningTime = "";
    let reason = "";
    let location = "";
    let subFilter = "/adbe.pkcs7.detached";

    try {
      const scanStart = Math.max(0, match.index - 1200);
      const scanEnd = Math.min(pdfText.length, match.index + 1600);
      const localContext = pdfText.substring(scanStart, scanEnd);

      const mMatch = /\/M\s*\(\s*(D:\d{14}[^)]*)\)/.exec(localContext);
      if (mMatch) {
        dictSigningTime = formatPdfDateToAdobeIst(mMatch[1]);
      }
      const reasonMatch = /\/Reason\s*\(([^)]{1,120})\)/.exec(localContext);
      if (reasonMatch) {
        const cleaned = reasonMatch[1].replace(/[^\x20-\x7E]/g, "").trim();
        if (cleaned) reason = cleaned;
      }
      const locMatch = /\/Location\s*\(([^)]{1,80})\)/.exec(localContext);
      if (locMatch) {
        const cleaned = locMatch[1].replace(/[^\x20-\x7E]/g, "").trim();
        if (cleaned) location = cleaned;
      }
      const sfMatch = /\/SubFilter\s*(\/[A-Za-z0-9._-]+)/.exec(localContext);
      if (sfMatch) {
        subFilter = sfMatch[1];
      }
    } catch {
      // ignore local dict parse issues on encrypted dictionaries
    }

    // Extract hex PKCS#7 /Contents between ByteRange gaps
    const midText = pdfText.substring(start1 + len1, start2);
    const hexStartIdx = midText.indexOf("<");
    const hexEndIdx = midText.lastIndexOf(">");
    if (hexStartIdx === -1 || hexEndIdx === -1 || hexEndIdx <= hexStartIdx) continue;

    const hexContents = midText.substring(hexStartIdx + 1, hexEndIdx).replace(/\s/g, "");
    const contentsBytes = new Uint8Array(Math.floor(hexContents.length / 2));
    for (let i = 0; i < contentsBytes.length * 2; i += 2) {
      contentsBytes[i / 2] = parseInt(hexContents.substring(i, i + 2), 16);
    }

    // Parse PKCS#7 DER contents
    let signerName = "Digital Signer (Certificate Protected)";
    let signingTime = "";
    let certificate: CertificateInfo | null = null;
    const certChain: string[] = [];
    let embeddedDigestBytes: Uint8Array | null = null;

    try {
      const { node: pkcs7Node } = parseAsn1(contentsBytes);

      // Extract authenticated signingTime attribute (OID 1.2.840.113549.1.9.5)
      const sigTimeNode = findAttributeValueByOid(pkcs7Node, SIGNING_TIME_OID);
      if (sigTimeNode) {
        signingTime = parseAsn1Time(sigTimeNode);
      }

      // Extract authenticated messageDigest attribute (OID 1.2.840.113549.1.9.4)
      const digestNode = findAttributeValueByOid(pkcs7Node, MESSAGE_DIGEST_OID);
      if (digestNode && digestNode.value instanceof Uint8Array) {
        embeddedDigestBytes = digestNode.value;
      }

      // Collect X.509 Certificates
      const collectedCerts: Asn1Node[] = [];
      const findCertificates = (node: Asn1Node) => {
        if (node.tag === ASN1_TAGS.SEQUENCE && Array.isArray(node.value) && node.value.length === 3) {
          const tbs = node.value[0];
          const sigAlg = node.value[1];
          const sigVal = node.value[2];
          if (
            tbs.tag === ASN1_TAGS.SEQUENCE &&
            sigAlg.tag === ASN1_TAGS.SEQUENCE &&
            sigVal.tag === ASN1_TAGS.BIT_STRING &&
            Array.isArray(tbs.value) &&
            tbs.value.some((c) => c.tag === ASN1_TAGS.SEQUENCE && Array.isArray(c.value) && c.value.some((g) => g.tag === ASN1_TAGS.SET))
          ) {
            collectedCerts.push(node);
            return;
          }
        }
        if (Array.isArray(node.value)) {
          node.value.forEach(findCertificates);
        }
      };
      findCertificates(pkcs7Node);

      if (collectedCerts.length > 0) {
        // Choose end-entity cert (the one whose subject is not a CA or first non-CA cert)
        const parsedCerts = collectedCerts
          .map((c) => parseCertificate(c))
          .filter((c): c is CertificateInfo => c !== null);

        const endEntity =
          parsedCerts.find((c) => c.subject !== c.issuer && !/Root CA|Sub-CA/i.test(c.subject)) ||
          parsedCerts[0];

        if (endEntity) {
          certificate = endEntity;
          const cnMatch = endEntity.subject.match(/CN=([^,]+)/);
          signerName = cnMatch ? cnMatch[1].trim() : endEntity.subject;
        }

        parsedCerts.forEach((parsed, idx) => {
          const role =
            parsed === endEntity
              ? "End-Entity Signer"
              : parsed.subject === parsed.issuer
              ? "Root CA"
              : idx === parsedCerts.length - 1
              ? "Issuing CA"
              : "Intermediate CA";
          certChain.push(`${role}: ${parsed.subject} (Issued by: ${parsed.issuer})`);
        });
      }
    } catch (err) {
      console.error("PKCS7 DER parse failed:", err);
    }

    // Real cryptographic ByteRange digest computation & comparison
    const blockA = pdfBytes.subarray(start1, start1 + len1);
    const blockB = pdfBytes.subarray(start2, start2 + len2);
    const signedData = new Uint8Array(blockA.length + blockB.length);
    signedData.set(blockA, 0);
    signedData.set(blockB, blockA.length);

    let hashAlgorithm = "SHA-256";
    let computedDigestHex = "";
    let embeddedDigestHex = embeddedDigestBytes ? bytesToHex(embeddedDigestBytes, "") : "";
    let digestVerified = false;
    let isTampered = false;

    try {
      // Pick hash algorithm matching embedded digest length (20=SHA-1, 32=SHA-256, 48=SHA-384, 64=SHA-512)
      if (embeddedDigestBytes?.length === 20) hashAlgorithm = "SHA-1";
      else if (embeddedDigestBytes?.length === 48) hashAlgorithm = "SHA-384";
      else if (embeddedDigestBytes?.length === 64) hashAlgorithm = "SHA-512";
      else hashAlgorithm = "SHA-256";

      const hashBuffer = await crypto.subtle.digest(hashAlgorithm, signedData);
      const computedBytes = new Uint8Array(hashBuffer);
      computedDigestHex = bytesToHex(computedBytes, "");

      if (embeddedDigestBytes && embeddedDigestBytes.length === computedBytes.length) {
        let allEqual = true;
        for (let i = 0; i < computedBytes.length; i++) {
          if (computedBytes[i] !== embeddedDigestBytes[i]) {
            allEqual = false;
            break;
          }
        }
        digestVerified = allEqual;
        isTampered = !allEqual;
      } else {
        // Fallback when PKCS#7 uses direct content digest without authenticatedAttributes:
        // keep digestVerified strictly false unless an embedded hash matched byte-for-byte
        digestVerified = false;
        isTampered = !byteRangeCoversFile;
      }
    } catch (err) {
      console.error("Cryptographic digest verification failed:", err);
      isTampered = true;
    }

    // Merge decrypted /Sig dictionary metadata & X.509 /Cert (crucial for password-protected /adbe.x509.rsa_sha1 e-Aadhaar)
    if (decryptedMeta) {
      if (!certificate && decryptedMeta.certificate) {
        certificate = decryptedMeta.certificate;
      }
      if (certChain.length === 0 && decryptedMeta.certChain.length > 0) {
        certChain.push(...decryptedMeta.certChain);
      }
      if (decryptedMeta.signerName) {
        signerName = decryptedMeta.signerName;
      }
      if (!signingTime && decryptedMeta.signingTime) {
        signingTime = decryptedMeta.signingTime;
      }
      if (!reason && decryptedMeta.reason) {
        reason = decryptedMeta.reason;
      }
      if (!location && decryptedMeta.location) {
        location = decryptedMeta.location;
      }
      if (decryptedMeta.subFilter) {
        subFilter = decryptedMeta.subFilter;
      }
    }

    if (!signingTime) {
      signingTime = dictSigningTime || certificate?.validFrom || "";
    }

    signatures.push({
      signerName,
      signingTime,
      reason,
      location,
      subFilter,
      isTampered,
      // Fail closed: only mark cryptographically valid when the embedded digest matched.
      isValid: !isTampered && digestVerified,
      digestVerified,
      byteRangeCoversFile,
      hashAlgorithm,
      computedDigestHex,
      embeddedDigestHex,
      certificate,
      certChain,
      byteRange,
    });
  }

  return signatures;
}
