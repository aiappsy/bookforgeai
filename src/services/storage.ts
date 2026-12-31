import { db, auth } from './firebase';
import { collection, doc, setDoc, getDoc, getDocs, deleteDoc, query, where, writeBatch } from 'firebase/firestore';

export interface ProjectSave {
  id: string; // Document ID
  title: string;
  updatedAt: number;
  item_idea: string;
  idea: string;
  category: string;
  research: any;
  outline: string;
  chapters: any[];
  bookDetails: any;
  assets: any;
  chats: any;
  continuityMemory?: any;
  characterBible?: any;
  chapterIllustrations?: any;
}

export interface TrashItem {
  id: string;
  title: string;
  deletedAt: number;
  updatedAt: number;
  category: string;
  chapterCount: number;
  wordCount: number;
  idea?: string;
  data: ProjectSave;
}

let isFirestoreQuotaExceeded = false;

// --- IndexedDB High-Capacity Image & Project Store (survives reloads, no 5MB localStorage / 1MB Firestore cap) ---
const IDB_NAME = 'bookforge_image_store';
const IDB_STORE = 'images';
const IDB_PROJECTS_STORE = 'projects';

function openImageDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(IDB_NAME, 2);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
        if (!database.objectStoreNames.contains(IDB_PROJECTS_STORE)) {
          database.createObjectStore(IDB_PROJECTS_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveProjectToIDB(project: ProjectSave): Promise<void> {
  if (!project?.id) return;
  const database = await openImageDB();
  if (!database || !database.objectStoreNames.contains(IDB_PROJECTS_STORE)) return;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_PROJECTS_STORE, 'readwrite');
      tx.objectStore(IDB_PROJECTS_STORE).put(project, project.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadProjectFromIDB(id: string): Promise<ProjectSave | null> {
  if (!id) return null;
  const database = await openImageDB();
  if (!database || !database.objectStoreNames.contains(IDB_PROJECTS_STORE)) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_PROJECTS_STORE, 'readonly');
      const req = tx.objectStore(IDB_PROJECTS_STORE).get(id);
      req.onsuccess = () => resolve((req.result as ProjectSave) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function deleteProjectFromIDB(id: string): Promise<void> {
  if (!id) return;
  const database = await openImageDB();
  if (!database || !database.objectStoreNames.contains(IDB_PROJECTS_STORE)) return;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_PROJECTS_STORE, 'readwrite');
      tx.objectStore(IDB_PROJECTS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function listProjectsFromIDB(): Promise<any[]> {
  const database = await openImageDB();
  if (!database || !database.objectStoreNames.contains(IDB_PROJECTS_STORE)) return [];
  return new Promise((resolve) => {
    const items: any[] = [];
    try {
      const tx = database.transaction(IDB_PROJECTS_STORE, 'readonly');
      const req = tx.objectStore(IDB_PROJECTS_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const p = cursor.value as ProjectSave;
          if (p && p.id && hasProjectContent(p)) {
            items.push({
              id: p.id,
              title: p.title || p.bookDetails?.title || 'Untitled Book',
              updatedAt: p.updatedAt || Date.now(),
              category: p.category || 'non_fiction',
              idea: p.idea || ''
            });
          }
          cursor.continue();
        } else {
          resolve(items);
        }
      };
      req.onerror = () => resolve(items);
    } catch {
      resolve(items);
    }
  });
}

export async function saveImagesToIDB(projectId: string, entries: Record<string, string>): Promise<void> {
  const keys = Object.keys(entries).filter(k => entries[k] && entries[k].length > 50);
  if (keys.length === 0) return;
  const database = await openImageDB();
  if (!database) return;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      for (const key of keys) {
        store.put(entries[key], `${projectId}::${key}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadProjectImagesFromIDB(projectId: string): Promise<Record<string, string>> {
  const database = await openImageDB();
  if (!database) return {};
  return new Promise((resolve) => {
    const result: Record<string, string> = {};
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const prefix = `${projectId}::`;
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const k = String(cursor.key);
          if (k.startsWith(prefix) && typeof cursor.value === 'string') {
            result[k.slice(prefix.length)] = cursor.value;
          }
          cursor.continue();
        } else {
          resolve(result);
        }
      };
      req.onerror = () => resolve(result);
    } catch {
      resolve(result);
    }
  });
}

async function hydrateProjectImages(project: ProjectSave | null): Promise<ProjectSave | null> {
  if (!project || !project.id) return project;
  try {
    const stored = await loadProjectImagesFromIDB(project.id);
    if (Object.keys(stored).length === 0) return project;

    const hydratedIllustrations = Array.isArray(project.chapterIllustrations)
      ? project.chapterIllustrations.map((ill: any) => ({
          ...ill,
          imageUrl: (ill.imageUrl && ill.imageUrl.length > 50) ? ill.imageUrl : (stored[ill.id] || ill.imageUrl || '')
        }))
      : project.chapterIllustrations;

    const hydratedAssets = project.assets
      ? {
          ...project.assets,
          coverUrl: (project.assets.coverUrl && project.assets.coverUrl.length > 50)
            ? project.assets.coverUrl
            : (stored['__cover__'] || project.assets.coverUrl || null)
        }
      : project.assets;

    return {
      ...project,
      chapterIllustrations: hydratedIllustrations,
      assets: hydratedAssets
    };
  } catch {
    return project;
  }
}

function buildLightweightProjectPayload(project: ProjectSave): ProjectSave {
  return {
    ...project,
    chapterIllustrations: Array.isArray(project.chapterIllustrations)
      ? project.chapterIllustrations.map((ill: any) => ({
          ...ill,
          imageUrl: ill.imageUrl && ill.imageUrl.length > 35000 ? '' : ill.imageUrl
        }))
      : project.chapterIllustrations,
    assets: project.assets
      ? {
          ...project.assets,
          coverUrl: project.assets?.coverUrl && project.assets.coverUrl.length > 35000 ? '' : project.assets?.coverUrl
        }
      : project.assets
  };
}

// Helper to test if a project contains meaningful user content (avoids creating ghost blank drafts)
export const hasProjectContent = (proj: any): boolean => {
  if (!proj) return false;
  const title = (proj.title || proj.bookDetails?.title || '').trim();
  const idea = (proj.idea || proj.item_idea || '').trim();
  const outline = (proj.outline || '').trim();
  const chapters = Array.isArray(proj.chapters) ? proj.chapters : [];
  const hasChaptersWithContent = chapters.some((c: any) => c && c.content && c.content.trim().length > 0);
  const isCustomTitle = Boolean(title && title !== 'Untitled Project' && title !== 'Untitled Book' && title !== 'Untitled Manuscript');
  
  return Boolean(isCustomTitle || idea.length > 0 || outline.length > 0 || chapters.length > 0 || proj.research || proj.assets?.coverUrl || (proj.characterBible && proj.characterBible.length > 0));
};

// Helper to update local storage index of projects
const updateLocalStorageIndex = (proj: { id: string; title: string; updatedAt: number; category?: string; idea?: string }) => {
  try {
    const raw = localStorage.getItem('kdp_projects_index');
    let list: any[] = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex(p => p.id === proj.id);
    const summary = {
      id: proj.id,
      title: proj.title || 'Untitled Book',
      updatedAt: proj.updatedAt || Date.now(),
      category: proj.category || 'non_fiction',
      idea: proj.idea || ''
    };
    if (idx >= 0) {
      list[idx] = summary;
    } else {
      list.push(summary);
    }
    localStorage.setItem('kdp_projects_index', JSON.stringify(list));
  } catch (e) {
    console.warn("LocalStorage index write failed:", e);
  }
};

// Helper to get trash set IDs
const getTrashSet = (): Set<string> => {
  const set = new Set<string>();
  try {
    const raw = localStorage.getItem('kdp_trash_bin');
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        list.forEach(item => { if (item && item.id) set.add(item.id); });
      }
    }
  } catch (e) {}
  return set;
};

export const getTrashList = async (): Promise<TrashItem[]> => {
  let list: TrashItem[] = [];
  try {
    const raw = localStorage.getItem('kdp_trash_bin');
    if (raw) list = JSON.parse(raw);
  } catch (e) {
    console.warn("Error reading trash list:", e);
  }
  return Array.isArray(list) ? list.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)) : [];
};

export const moveToTrash = async (id: string): Promise<TrashItem | null> => {
  try {
    let projData: ProjectSave | null = null;
    const raw = localStorage.getItem(`kdp_project_${id}`);
    if (raw) {
      try { projData = JSON.parse(raw); } catch (e) {}
    }

    if (!projData) {
      projData = await loadProject(id);
    }

    const chaps = projData && Array.isArray(projData.chapters) ? projData.chapters : [];
    let wordCount = 0;
    chaps.forEach((c: any) => {
      if (c?.content) wordCount += c.content.trim().split(/\s+/).filter(Boolean).length;
    });

    // Always remove from active storage FIRST (LocalStorage + IndexedDB + Emergency + Firestore)
    // so deletion NEVER fails due to localStorage quota limits on large 60k+ word books!
    try {
      localStorage.removeItem(`kdp_project_${id}`);
      localStorage.removeItem(`kdp_emergency_${id}`);
      const indexRaw = localStorage.getItem('kdp_projects_index');
      if (indexRaw) {
        const idxList = JSON.parse(indexRaw);
        const updatedIdx = idxList.filter((p: any) => p.id !== id);
        localStorage.setItem('kdp_projects_index', JSON.stringify(updatedIdx));
      }
    } catch (e) {
      console.warn('LocalStorage cleanup warning:', e);
    }

    await deleteProjectFromIDB(id);

    if (!isFirestoreQuotaExceeded && auth.currentUser) {
      try {
        await deleteDoc(doc(db, 'projects', id));
      } catch (e: any) {
        if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota limit exceeded')) {
          isFirestoreQuotaExceeded = true;
        }
      }
    }

    const trashItem: TrashItem = {
      id,
      title: projData?.title || projData?.bookDetails?.title || 'Deleted Manuscript',
      deletedAt: Date.now(),
      updatedAt: projData?.updatedAt || Date.now(),
      category: projData?.category || 'non_fiction',
      chapterCount: chaps.length,
      wordCount,
      idea: projData?.idea || '',
      data: projData || ({ id, title: 'Deleted Manuscript', updatedAt: Date.now() } as ProjectSave)
    };

    // Best-effort Trash Bin save (gracefully handles 5MB localStorage quota by stripping heavy base64 assets or trimming old trash)
    try {
      const trashList = await getTrashList();
      const filteredTrash = trashList.filter(t => t.id !== id);
      const safeData = projData
        ? {
            ...projData,
            assets: projData.assets ? { ...projData.assets, coverUrl: undefined, audioUrl: undefined } : undefined,
            chapterIllustrations: undefined
          }
        : trashItem.data;
      const compactTrashItem: TrashItem = { ...trashItem, data: safeData };
      filteredTrash.unshift(compactTrashItem);
      try {
        localStorage.setItem('kdp_trash_bin', JSON.stringify(filteredTrash.slice(0, 20)));
      } catch {
        // Quota tight: keep only latest 5 compact items, or metadata-only if still too big
        try {
          localStorage.setItem('kdp_trash_bin', JSON.stringify(filteredTrash.slice(0, 5)));
        } catch {
          const metaOnly = filteredTrash.slice(0, 10).map(t => ({ ...t, data: { id: t.id, title: t.title, updatedAt: t.updatedAt } as ProjectSave }));
          localStorage.setItem('kdp_trash_bin', JSON.stringify(metaOnly));
        }
      }
    } catch (e) {
      console.warn('Trash bin save skipped due to storage quota:', e);
    }

    return trashItem;
  } catch (e) {
    console.error("Error moving project to trash:", e);
    return null;
  }
};

export const restoreFromTrash = async (id: string): Promise<ProjectSave | null> => {
  try {
    const trashList = await getTrashList();
    const item = trashList.find(t => t.id === id);
    if (!item || !item.data) return null;

    const restoredProject = item.data;
    restoredProject.updatedAt = Date.now();

    // 1. Remove from Trash Bin
    const remainingTrash = trashList.filter(t => t.id !== id);
    localStorage.setItem('kdp_trash_bin', JSON.stringify(remainingTrash));

    // 2. Save back to active LocalStorage & Firestore
    await saveProject(restoredProject);

    return restoredProject;
  } catch (e) {
    console.error("Error restoring project from trash:", e);
    return null;
  }
};

export const permanentlyDeleteFromTrash = async (id: string) => {
  try {
    const trashList = await getTrashList();
    const remaining = trashList.filter(t => t.id !== id);
    localStorage.setItem('kdp_trash_bin', JSON.stringify(remaining));

    localStorage.removeItem(`kdp_project_${id}`);
    localStorage.removeItem(`kdp_emergency_${id}`);
    await deleteProjectFromIDB(id);

    if (!isFirestoreQuotaExceeded && auth.currentUser) {
      try {
        await deleteDoc(doc(db, 'projects', id));
      } catch (e) {}
    }
  } catch (e) {
    console.error("Error permanently deleting project:", e);
  }
};

export const emptyTrash = async () => {
  try {
    const trashList = await getTrashList();
    trashList.forEach(t => {
      localStorage.removeItem(`kdp_project_${t.id}`);
      localStorage.removeItem(`kdp_emergency_${t.id}`);
    });
    localStorage.removeItem('kdp_trash_bin');
  } catch (e) {
    console.error("Error emptying trash:", e);
  }
};

export const getProjectsList = async (): Promise<any[]> => {
  let localList: any[] = [];
  const trashIds = getTrashSet();

  try {
    const raw = localStorage.getItem('kdp_projects_index');
    if (raw) localList = JSON.parse(raw);

    // Auto-discover any orphaned project keys in LocalStorage and add them to the index ONLY IF THEY HAVE REAL CONTENT
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('kdp_project_') && key !== 'kdp_projects_index') {
        try {
          const itemRaw = localStorage.getItem(key);
          if (itemRaw) {
            const p = JSON.parse(itemRaw);
            if (p && p.id && !trashIds.has(p.id)) {
              if (hasProjectContent(p)) {
                const exists = localList.some((x: any) => x.id === p.id);
                if (!exists) {
                  localList.push({
                    id: p.id,
                    title: p.title || p.bookDetails?.title || 'Untitled Book',
                    updatedAt: p.updatedAt || Date.now(),
                    category: p.category || 'non_fiction',
                    idea: p.idea || ''
                  });
                }
              } else {
                // Prune 0-content empty ghost file from storage so it doesn't clutter
                localStorage.removeItem(key);
              }
            }
          }
        } catch (e) {}
      }
    }

    // Filter out trashed items and ghost items
    localList = localList.filter((p: any) => {
      if (!p || !p.id || trashIds.has(p.id)) return false;
      const rawItem = localStorage.getItem(`kdp_project_${p.id}`);
      if (rawItem) {
        try {
          const parsed = JSON.parse(rawItem);
          return hasProjectContent(parsed);
        } catch (e) {
          return true;
        }
      }
      return true;
    });

    localStorage.setItem('kdp_projects_index', JSON.stringify(localList));
  } catch (e) {
    console.warn("LocalStorage read error:", e);
  }

  // Merge IndexedDB projects (handles 100k+ word books that exceed 5MB localStorage quota)
  try {
    const idbList = await listProjectsFromIDB();
    for (const ip of idbList) {
      if (!ip?.id || trashIds.has(ip.id)) continue;
      const existingIdx = localList.findIndex((x: any) => x.id === ip.id);
      if (existingIdx < 0) {
        localList.push(ip);
      } else if ((ip.updatedAt || 0) > (localList[existingIdx].updatedAt || 0)) {
        localList[existingIdx] = ip;
      }
    }
  } catch {}

  if (isFirestoreQuotaExceeded || !auth.currentUser) {
    return [...localList].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  try {
    const q = query(collection(db, 'projects'), where('ownerId', '==', auth.currentUser.uid));
    const qs = await getDocs(q);
    const remoteList = qs.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Merge remote with local, excluding trashed
    const map = new Map<string, any>();
    localList.forEach(p => {
      if (!trashIds.has(p.id)) map.set(p.id, p);
    });
    
    remoteList.forEach((p: any) => {
      if (trashIds.has(p.id)) return;
      const existing = map.get(p.id);
      if (!existing || (p.updatedAt && p.updatedAt > existing.updatedAt)) {
        map.set(p.id, p);
      }
    });

    return Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (e: any) {
    if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota limit exceeded')) {
      isFirestoreQuotaExceeded = true;
      console.warn("Firestore quota limit exceeded. Switching to LocalStorage mode.");
    } else {
      console.warn("Failed to fetch remote projects list:", e);
    }
    return [...localList].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
};

export const saveProject = async (project: ProjectSave) => {
  // 1. Persist all heavy full-res illustrations & cover to IndexedDB (unlimited local storage, survives Ctrl+F5!)
  try {
    const idbEntries: Record<string, string> = {};
    if (Array.isArray(project.chapterIllustrations)) {
      for (const ill of project.chapterIllustrations) {
        if (ill?.id && typeof ill.imageUrl === 'string' && ill.imageUrl.length > 50) {
          idbEntries[ill.id] = ill.imageUrl;
        }
      }
    }
    if (project.assets?.coverUrl && typeof project.assets.coverUrl === 'string' && project.assets.coverUrl.length > 50) {
      idbEntries['__cover__'] = project.assets.coverUrl;
    }
    if (Object.keys(idbEntries).length > 0) {
      await saveImagesToIDB(project.id, idbEntries);
    }
  } catch (idbErr) {
    console.warn("IndexedDB image save warning:", idbErr);
  }

  // 2. Always save full lightweight project (all chapters!) to IndexedDB first (GB capacity — never hits 5MB localStorage limit!)
  const lightweight = buildLightweightProjectPayload(project);
  await saveProjectToIDB(lightweight);

  // 3. Also mirror to LocalStorage when space allows
  try {
    localStorage.setItem(`kdp_project_${project.id}`, JSON.stringify(lightweight));
    updateLocalStorageIndex({
      id: project.id,
      title: project.title,
      updatedAt: project.updatedAt || Date.now(),
      category: project.category,
      idea: project.idea
    });
  } catch (e: any) {
    console.warn("LocalStorage save skipped (quota full — safely persisted in IndexedDB):", e);
  }

  if (isFirestoreQuotaExceeded || !auth.currentUser) return;

  try {
    const docRef = doc(db, 'projects', project.id);
    
    // Use lightweight payload for Firestore parent doc so it NEVER exceeds Firestore's 1 MiB document limit
    const projData = {
      ownerId: auth.currentUser.uid,
      title: lightweight.title || 'Untitled Book',
      updatedAt: lightweight.updatedAt || Date.now(),
      idea: lightweight.idea || '',
      category: lightweight.category || 'non_fiction',
      research: lightweight.research ? JSON.stringify(lightweight.research) : "null",
      outline: lightweight.outline || '',
      bookDetails: lightweight.bookDetails ? JSON.stringify(lightweight.bookDetails) : "null",
      assets: lightweight.assets ? JSON.stringify(lightweight.assets) : "null",
      continuityMemory: lightweight.continuityMemory ? JSON.stringify(lightweight.continuityMemory) : "null",
      characterBible: lightweight.characterBible ? JSON.stringify(lightweight.characterBible) : "null",
      chapterIllustrations: lightweight.chapterIllustrations ? JSON.stringify(lightweight.chapterIllustrations) : "null"
    };

    await setDoc(docRef, projData, { merge: true });

    // Handle chapters & chats in a Firestore WriteBatch (faster + removes deleted "zombie" chapters)
    const batch = writeBatch(db);
    let batchOps = 0;

    if (Array.isArray(project.chapters)) {
      const currentChapterIds = new Set(project.chapters.map((c: any) => c.id));
      // Prune chapters deleted locally so they don't resurrect on next load
      try {
        const existingChQ = query(
          collection(db, 'projects', project.id, 'chapters'),
          where('ownerId', '==', auth.currentUser.uid)
        );
        const existingChSnap = await getDocs(existingChQ);
        existingChSnap.forEach((d) => {
          if (!currentChapterIds.has(d.id)) {
            batch.delete(d.ref);
            batchOps++;
          }
        });
      } catch (pruneErr) {
        console.warn("Could not prune deleted chapters from Firestore:", pruneErr);
      }

      project.chapters.forEach((chap, idx) => {
        const chapRef = doc(db, 'projects', project.id, 'chapters', chap.id);
        batch.set(
          chapRef,
          {
            projectId: project.id,
            ownerId: auth.currentUser!.uid,
            title: chap.title || '',
            content: chap.content || '',
            status: chap.status || 'pending',
            order: idx
          },
          { merge: true }
        );
        batchOps++;
      });
    }

    if (project.chats) {
      for (const [targetId, messages] of Object.entries(project.chats)) {
        const chatRef = doc(db, 'projects', project.id, 'chats', targetId);
        batch.set(
          chatRef,
          {
            projectId: project.id,
            ownerId: auth.currentUser.uid,
            targetId: targetId,
            messages: JSON.stringify(messages)
          },
          { merge: true }
        );
        batchOps++;
      }
    }

    if (batchOps > 0) {
      await batch.commit();
    }
  } catch(e: any) {
    if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota limit exceeded')) {
      isFirestoreQuotaExceeded = true;
      console.warn("Firestore save failed due to quota limit. Falling back to LocalStorage.");
    } else {
      console.warn("Firestore save failed:", e);
    }
  }
};

export const loadProject = async (id: string): Promise<ProjectSave | null> => {
  let lsData: ProjectSave | null = null;
  try {
    const raw = localStorage.getItem(`kdp_project_${id}`);
    if (raw) lsData = JSON.parse(raw);
  } catch (e) {
    console.warn("LocalStorage load error:", e);
  }

  const idbData = await loadProjectFromIDB(id);
  const pickRicher = (a: ProjectSave | null, b: ProjectSave | null): ProjectSave | null => {
    if (!a) return b;
    if (!b) return a;
    const aCh = Array.isArray(a.chapters) ? a.chapters.length : 0;
    const bCh = Array.isArray(b.chapters) ? b.chapters.length : 0;
    // Never let an empty 0-chapter snapshot overwrite one that has real chapters
    if (aCh > 0 && bCh === 0) return a;
    if (bCh > 0 && aCh === 0) return b;
    return (a.updatedAt || 0) >= (b.updatedAt || 0) ? a : b;
  };

  const localData = pickRicher(idbData, lsData);

  if (isFirestoreQuotaExceeded || !auth.currentUser) {
    return await hydrateProjectImages(localData);
  }

  try {
    const pjRef = doc(db, 'projects', id);
    const pjSnap = await getDoc(pjRef);
    if (!pjSnap.exists()) return await hydrateProjectImages(localData);

    const proj = pjSnap.data() as any;

    // Load chapters
    const chQ = query(collection(db, 'projects', id, 'chapters'), where('ownerId', '==', auth.currentUser.uid));
    const chSnap = await getDocs(chQ);
    const chapters = chSnap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a: any, b: any) => a.order - b.order);

    // Load chats
    const ctQ = query(collection(db, 'projects', id, 'chats'), where('ownerId', '==', auth.currentUser.uid));
    const ctSnap = await getDocs(ctQ);
    const chats: any = {};
    ctSnap.forEach(d => {
        try {
          chats[d.data().targetId] = JSON.parse(d.data().messages);
        } catch (err) {}
    });

    const remoteProj: ProjectSave = {
        id,
        title: proj.title,
        updatedAt: proj.updatedAt,
        item_idea: proj.idea,
        idea: proj.idea,
        category: proj.category,
        research: proj.research && proj.research !== "null" ? JSON.parse(proj.research) : null,
        outline: proj.outline,
        bookDetails: proj.bookDetails && proj.bookDetails !== "null" ? JSON.parse(proj.bookDetails) : null,
        assets: proj.assets && proj.assets !== "null" ? JSON.parse(proj.assets) : {},
        continuityMemory: proj.continuityMemory && proj.continuityMemory !== "null" ? JSON.parse(proj.continuityMemory) : undefined,
        characterBible: proj.characterBible && proj.characterBible !== "null" ? JSON.parse(proj.characterBible) : undefined,
        chapterIllustrations: proj.chapterIllustrations && proj.chapterIllustrations !== "null" ? JSON.parse(proj.chapterIllustrations) : undefined,
        chapters: chapters.map((c: any) => ({
            id: c.id,
            title: c.title,
            content: c.content,
            status: c.status
        })),
        chats
    };

    const best = pickRicher(localData, remoteProj);
    return await hydrateProjectImages(best);
  } catch(e: any) {
    if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota limit exceeded')) {
      isFirestoreQuotaExceeded = true;
      console.warn("Firestore load failed due to quota limit. Using LocalStorage project copy.");
    } else {
      console.warn("Load failed:", e);
    }
    return await hydrateProjectImages(localData);
  }
};

export const deleteProject = async (id: string, permanent: boolean = false) => {
  if (!permanent) {
    return await moveToTrash(id);
  }
  return await permanentlyDeleteFromTrash(id);
};

export const getUserSettings = async () => {
    let localConf = null;
    try {
      const raw = localStorage.getItem('kdp_user_settings');
      if (raw) localConf = JSON.parse(raw);
    } catch (e) {}

    if (isFirestoreQuotaExceeded || !auth.currentUser) return localConf;

    try {
        const sRef = doc(db, 'users', auth.currentUser.uid, 'settings', 'config');
        const snap = await getDoc(sRef);
        return snap.exists() ? snap.data() : localConf;
    } catch (e: any) {
        if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota limit exceeded')) {
          isFirestoreQuotaExceeded = true;
        }
        return localConf;
    }
};

export const saveUserSettings = async (data: any) => {
    try {
      localStorage.setItem('kdp_user_settings', JSON.stringify(data));
    } catch (e) {}

    if (isFirestoreQuotaExceeded || !auth.currentUser) return;

    try {
      const sRef = doc(db, 'users', auth.currentUser.uid, 'settings', 'config');
      await setDoc(sRef, data, { merge: true });
    } catch (e: any) {
      if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota limit exceeded')) {
        isFirestoreQuotaExceeded = true;
      }
    }
};

export const saveEmergencySnapshot = (projectData: any) => {
  try {
    if (!projectData) return;
    const key = `kdp_emergency_${projectData.id || 'current'}`;
    const snap = {
      ...projectData,
      emergencyTimestamp: Date.now()
    };
    localStorage.setItem(key, JSON.stringify(snap));
  } catch (e) {
    console.warn("Emergency snapshot save failed:", e);
  }
};

export const scanAllLocalBackups = (): Array<{ id: string; key: string; title: string; updatedAt: number; chapterCount: number; wordCount: number; data: any }> => {
  const results: Array<{ id: string; key: string; title: string; updatedAt: number; chapterCount: number; wordCount: number; data: any }> = [];

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;

      if (key.startsWith('kdp_project_') || key.startsWith('kdp_emergency_') || key.startsWith('kdp_backup_')) {
        if (key === 'kdp_projects_index') continue;

        try {
          const raw = localStorage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (!parsed) continue;

          const chaps = Array.isArray(parsed.chapters) ? parsed.chapters : [];
          let wordCount = 0;
          chaps.forEach((c: any) => {
            if (c?.content) wordCount += c.content.trim().split(/\s+/).filter(Boolean).length;
          });

          const title = parsed.title || parsed.bookDetails?.title || 'Untitled Manuscript';
          const updatedAt = parsed.updatedAt || parsed.emergencyTimestamp || Date.now();
          const id = parsed.id || key;

          results.push({
            id,
            key,
            title,
            updatedAt,
            chapterCount: chaps.length,
            wordCount,
            data: parsed
          });
        } catch (err) {}
      }
    }
  } catch (e) {
    console.warn("Error scanning LocalStorage backups:", e);
  }

  return results.sort((a, b) => b.updatedAt - a.updatedAt);
};

export interface PublishedLandingData {
  id: string;
  projectId?: string;
  updatedAt: number;
  bookDetails: any;
  landingCopyData: any;
  coverUrl?: string;
  sampleChapterText?: string;
}

export const savePublishedLandingPage = async (data: PublishedLandingData) => {
  try {
    localStorage.setItem(`kdp_published_landing_${data.id}`, JSON.stringify(data));
  } catch (e) {
    console.warn("LocalStorage published landing save failed:", e);
  }

  if (isFirestoreQuotaExceeded || !auth.currentUser) return;

  try {
    const docRef = doc(db, 'published_landings', data.id);
    await setDoc(docRef, {
      ...data,
      ownerId: auth.currentUser.uid,
      bookDetails: data.bookDetails ? JSON.stringify(data.bookDetails) : "null",
      landingCopyData: data.landingCopyData ? JSON.stringify(data.landingCopyData) : "null"
    }, { merge: true });
  } catch (e: any) {
    if (e?.code === 'resource-exhausted' || e?.message?.includes('Quota limit exceeded')) {
      isFirestoreQuotaExceeded = true;
    }
    console.warn("Firestore published landing save error:", e);
  }
};

export const getPublishedLandingPage = async (id: string): Promise<PublishedLandingData | null> => {
  let localData: PublishedLandingData | null = null;
  try {
    const raw = localStorage.getItem(`kdp_published_landing_${id}`);
    if (raw) localData = JSON.parse(raw);
  } catch (e) {}

  if (isFirestoreQuotaExceeded) return localData;

  try {
    const docRef = doc(db, 'published_landings', id);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return localData;

    const rawData = snap.data() as any;
    return {
      id: rawData.id || id,
      projectId: rawData.projectId,
      updatedAt: rawData.updatedAt || Date.now(),
      coverUrl: rawData.coverUrl,
      sampleChapterText: rawData.sampleChapterText,
      bookDetails: rawData.bookDetails && rawData.bookDetails !== "null" ? JSON.parse(rawData.bookDetails) : rawData.bookDetails,
      landingCopyData: rawData.landingCopyData && rawData.landingCopyData !== "null" ? JSON.parse(rawData.landingCopyData) : rawData.landingCopyData
    };
  } catch (e) {
    return localData;
  }
};

export const deletePublishedLandingPage = async (id: string) => {
  try {
    localStorage.removeItem(`kdp_published_landing_${id}`);
  } catch (e) {}

  if (isFirestoreQuotaExceeded) return;

  try {
    await deleteDoc(doc(db, 'published_landings', id));
  } catch (e) {}
};

