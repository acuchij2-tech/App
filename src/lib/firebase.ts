import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
] as const;

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleAuthProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  googleAuthProvider.addScope(scope);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
if (typeof window !== 'undefined') {
  void testConnection();
}

// Strictly in-memory token caching (never localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedIdToken: string | null = null;

export function initAuth(
  onAuthSuccess?: (user: User, accessToken: string) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        cachedIdToken = null;
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      cachedIdToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
}

export async function googleSignIn(): Promise<{
  uid: string;
  email: string;
  displayName: string;
  idToken: string;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, googleAuthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('No se obtuvo el token de acceso de Google Drive.');
    }
    const idToken = await result.user.getIdToken();
    cachedAccessToken = credential.accessToken;
    cachedIdToken = idToken;
    await syncUserProfileToFirestore(result.user);
    return {
      uid: result.user.uid,
      email: result.user.email || '',
      displayName: result.user.displayName || '',
      idToken,
      accessToken: cachedAccessToken,
    };
  } catch (error) {
    console.error('Sign in error:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
}

export const signInWithGoogle = googleSignIn;

export async function getAccessToken(): Promise<string | null> {
  return cachedAccessToken;
}

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth.currentUser) {
    return cachedIdToken;
  }
  const token = await auth.currentUser.getIdToken(forceRefresh);
  cachedIdToken = token;
  return token;
}

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  cachedIdToken = null;
  await signOut(auth);
}

export const signOutGoogle = logout;

function sanitizeDocId(raw: string): string {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return clean || 'doc_default';
}

export async function syncUserProfileToFirestore(user: User): Promise<void> {
  const uid = sanitizeDocId(user.uid);
  const publicPath = `users/${uid}`;
  try {
    await setDoc(doc(db, 'users', uid), {
      uid,
      displayName: String(user.displayName || '').slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicPath);
  }

  if (user.email) {
    const privatePath = `users/${uid}/private/info`;
    try {
      await setDoc(doc(db, 'users', uid, 'private', 'info'), {
        uid,
        email: String(user.email).slice(0, 254),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }
}

export type DriveSyncCategory = 'RESPALDO_FISCAL' | 'CFDI_XML' | 'ENTREGABLE_PDF' | 'OTRO';

export interface DriveSyncRecord {
  id: string;
  ownerUid: string;
  driveFileId: string;
  fileName: string;
  mimeType: string;
  clientId?: string;
  category: DriveSyncCategory;
}

const VALID_CATEGORIES = new Set<DriveSyncCategory>([
  'RESPALDO_FISCAL',
  'CFDI_XML',
  'ENTREGABLE_PDF',
  'OTRO',
]);

export async function saveDriveSyncItemToFirestore(input: {
  driveFileId: string;
  fileName: string;
  mimeType: string;
  clientId?: string;
  category?: DriveSyncCategory;
}): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Debe iniciar sesión con Google para guardar metadatos en Firestore.');
  }
  const ownerUid = sanitizeDocId(auth.currentUser.uid);
  const driveFileId = sanitizeDocId(input.driveFileId);
  const itemId = sanitizeDocId(`${ownerUid}_${driveFileId}`);
  const category: DriveSyncCategory =
    input.category && VALID_CATEGORIES.has(input.category) ? input.category : 'RESPALDO_FISCAL';
  const payload = {
    ownerUid,
    driveFileId,
    fileName: String(input.fileName || 'archivo.json').slice(0, 255),
    mimeType: String(input.mimeType || 'application/octet-stream').slice(0, 150),
    clientId: String(input.clientId || '').slice(0, 32),
    category,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const path = `driveSyncItems/${itemId}`;
  try {
    await setDoc(doc(db, 'driveSyncItems', itemId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listDriveSyncItemsFromFirestore(): Promise<DriveSyncRecord[]> {
  if (!auth.currentUser) return [];
  const uid = sanitizeDocId(auth.currentUser.uid);
  const path = 'driveSyncItems';
  try {
    const q = query(collection(db, path), where('ownerUid', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Partial<DriveSyncRecord>;
      return {
        id: d.id,
        ownerUid: String(data.ownerUid || uid),
        driveFileId: String(data.driveFileId || ''),
        fileName: String(data.fileName || ''),
        mimeType: String(data.mimeType || ''),
        clientId: String(data.clientId || ''),
        category: (data.category as DriveSyncCategory) || 'OTRO',
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteDriveSyncItemFromFirestore(itemId: string): Promise<void> {
  const safeId = sanitizeDocId(itemId);
  const path = `driveSyncItems/${safeId}`;
  try {
    await deleteDoc(doc(db, 'driveSyncItems', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Google Drive REST API v3 Helpers (Client-Side OAuth Bearer Token)
// ============================================================================
export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

function requireDriveToken(): string {
  if (!cachedAccessToken) {
    throw new Error('Sesión de Google Drive no iniciada. Presione "Sign in with Google".');
  }
  return cachedAccessToken;
}

export async function listDriveFiles(searchTerm = ''): Promise<DriveFileItem[]> {
  const token = requireDriveToken();
  const safeTerm = searchTerm.replace(/['\\]/g, '').trim();
  const qParts = ['trashed = false'];
  if (safeTerm) {
    qParts.push(`name contains '${safeTerm}'`);
  }
  const params = new URLSearchParams({
    pageSize: '25',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
    q: qParts.join(' and '),
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    files?: DriveFileItem[];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || `Error HTTP ${res.status} al consultar Google Drive.`);
  }
  return Array.isArray(data.files) ? data.files : [];
}

export async function uploadDriveFile(params: {
  name: string;
  content: string;
  mimeType?: string;
  clientId?: string;
  category?: DriveSyncCategory;
}): Promise<DriveFileItem> {
  const token = requireDriveToken();
  const mimeType = params.mimeType || 'application/json';
  const metadata = {
    name: params.name,
    mimeType,
  };
  const boundary = `fiscaconta_${Date.now()}`;
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
    `${params.content}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  const file = (await res.json().catch(() => ({}))) as DriveFileItem & {
    error?: { message?: string };
  };
  if (!res.ok || !file.id) {
    throw new Error(file.error?.message || `Error HTTP ${res.status} al subir archivo a Google Drive.`);
  }
  await saveDriveSyncItemToFirestore({
    driveFileId: file.id,
    fileName: file.name || params.name,
    mimeType: file.mimeType || mimeType,
    clientId: params.clientId,
    category: params.category || 'RESPALDO_FISCAL',
  });
  return file;
}

export async function downloadDriveFileText(fileId: string): Promise<string> {
  const token = requireDriveToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Error HTTP ${res.status} al descargar archivo de Google Drive.`);
  }
  return await res.text();
}

export async function renameDriveFile(fileId: string, newName: string): Promise<DriveFileItem> {
  const token = requireDriveToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: newName.slice(0, 255) }),
    }
  );
  const file = (await res.json().catch(() => ({}))) as DriveFileItem & {
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(file.error?.message || `Error HTTP ${res.status} al renombrar archivo en Google Drive.`);
  }
  return file;
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  const token = requireDriveToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(data.error?.message || `Error HTTP ${res.status} al eliminar archivo de Google Drive.`);
  }
}

if (typeof window !== 'undefined') {
  const win = window as unknown as Record<string, unknown>;
  win.scpGoogleAuth = {
    signInWithGoogle: googleSignIn,
    googleSignIn,
    getAccessToken,
    getCurrentIdToken,
    signOutGoogle: logout,
    logout,
    initAuth,
    getCurrentUser: () => auth.currentUser,
  };
  win.scpGoogleDrive = {
    listDriveFiles,
    uploadDriveFile,
    downloadDriveFileText,
    renameDriveFile,
    deleteDriveFile,
    listDriveSyncItemsFromFirestore,
    saveDriveSyncItemToFirestore,
    deleteDriveSyncItemFromFirestore,
  };
}
