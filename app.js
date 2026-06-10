/* ============================================
   关键设计 — 作品集展示页 (JavaScript)
   IndexedDB 存储 + 上传/筛选/详情/动画
   ============================================ */

/* ---------- 状态 ---------- */
const DB_NAME = 'PortfolioDB';
const DB_VERSION = 1;
const STORE_NAME = 'works';
let db = null;
let currentWorks = [];
let currentFilter = 'all';
let currentDetailImages = [];
let isPublishMode = false;

/* ---------- IndexedDB 初始化 ---------- */
function initDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    request.onupgradeneeded = (e) => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains(STORE_NAME)) {
        const store = d.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        store.createIndex('type', 'type', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
  });
}

function getAllWorks() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('createdAt');
    const request = index.openCursor(null, 'prev');
    const results = [];
    request.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        results.push(cursor.value);
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    request.onerror = () => reject(request.error);
  });
}

function addWork(work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.add(work);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function deleteWork(id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/* ---------- 工具函数 ---------- */
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function compressImage(base64, maxW, quality) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let w = img.width, h = img.height;
      if (w > maxW) { h = h * maxW / w; w = maxW; }
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.src = base64;
  });
}

function formatDate(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '.' + String(d.getMonth()+1).padStart(2,'0') + '.' + String(d.getDate()).padStart(2,'0');
}


/* ---------- 发布模式检测 ---------- */
function detectPublishMode() {
  const params = new URLSearchParams(window.location.search);
  return params.has('publish') || window.location.protocol === 'file:';
}

/* ---------- 从 works.json 加载数据 ---------- */
async function loadPublishData() {
  try {
    const resp = await fetch('works.json');
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data.works || data.works.length === 0) return null;
    return data.works;
  } catch(e) {
    return null;
  }
}

function getTagClass(type) {
  switch(type) {
    case 'AIGC': return 'tag-aigc';
    case 'PS': return 'tag-ps';
    case '视频设计': return 'tag-video';
    default: return 'tag-ps';
  }
}

/* ---------- 渲染 ---------- */
function renderWorks(filter) {
  const grid = document.getElementById('workGrid');
  grid.innerHTML = '';
  
  let filtered = currentWorks;
  if (filter !== 'all') {
    filtered = currentWorks.filter(w => w.type === filter);
  }

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">+</div>
        <h3>还没有作品</h3>
        <p>点击右上角「上传作品」添加你的第一张海报</p>
      </div>
    `;
    return;
  }

  filtered.forEach((work, i) => {
    const card = document.createElement('div');
    card.className = 'work-card';
    card.dataset.index = i;
    card.dataset.id = work.id;
    
    const coverSrc = work.coverImage || '';
    const tagClass = getTagClass(work.type);
    
    card.innerHTML = `
      <div class="work-card-image">
        <img src="${coverSrc}" alt="${escapeHtml(work.title)}" loading="lazy">
        <div class="work-card-overlay">
          <span class="work-card-view">查看详情 →</span>
        </div>
      </div>
      <div class="work-card-info">
        <span class="work-card-title">${escapeHtml(work.title)}</span>
        <span class="work-card-tag ${tagClass}">${work.type}</span>
      </div>
    `;

    card.addEventListener('click', () => openDetail(work));
    grid.appendChild(card);
  });

  // 错开入场动画
  requestAnimationFrame(() => {
    document.querySelectorAll('.work-card').forEach((card, i) => {
      setTimeout(() => card.classList.add('visible'), i * 80);
    });
  });
}

function escapeHtml(text) {
  const d = document.createElement('div');
  d.textContent = text;
  return d.innerHTML;
}

/* ---------- 上传面板 ---------- */
let uploadImages = { cover: null, details: [], ai: [] };

function openUploadPanel() {
  document.getElementById('uploadOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
  uploadImages = { cover: null, details: [], ai: [] };
  document.getElementById('uploadForm').reset();
  document.getElementById('coverPreview').innerHTML = '<div class="upload-icon">+</div><div class="upload-text">点击或拖拽上传主图</div><div class="upload-hint">支持 JPG / PNG / WebP</div>';
  document.getElementById('detailsPreview').innerHTML = '';
  document.getElementById('aiPreview').innerHTML = '';
  document.getElementById('aiSection').style.display = 'none';
}

function closeUploadPanel() {
  document.getElementById('uploadOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

// 封面图片上传
function setupCoverUpload() {
  const zone = document.getElementById('coverUploadZone');
  const input = document.getElementById('coverInput');
  
  zone.addEventListener('click', () => input.click());
  
  input.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const b64 = await fileToBase64(file);
    uploadImages.cover = await compressImage(b64, 1200, 0.88);
    document.getElementById('coverPreview').innerHTML = `<img src="${uploadImages.cover}" alt="封面">`;
    zone.classList.add('has-image');
  });

  // 拖拽
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragover'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone.addEventListener('drop', async (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    const b64 = await fileToBase64(file);
    uploadImages.cover = await compressImage(b64, 1200, 0.88);
    document.getElementById('coverPreview').innerHTML = `<img src="${uploadImages.cover}" alt="封面">`;
    zone.classList.add('has-image');
  });
}

// 细节图上传
function setupDetailsUpload() {
  const input = document.getElementById('detailsInput');
  
  input.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      const b64 = await fileToBase64(file);
      const compressed = await compressImage(b64, 800, 0.85);
      uploadImages.details.push(compressed);
    }
    renderDetailPreviews();
    input.value = '';
  });
}

function renderDetailPreviews() {
  const container = document.getElementById('detailsPreview');
  container.innerHTML = '';
  uploadImages.details.forEach((src, i) => {
    const item = document.createElement('div');
    item.className = 'image-preview-item';
    item.innerHTML = `<img src="${src}" alt="细节${i+1}"><button class="remove-btn" data-detail-index="${i}">×</button>`;
    item.querySelector('.remove-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      uploadImages.details.splice(i, 1);
      renderDetailPreviews();
    });
    container.appendChild(item);
  });
}

// AI过程图上传
function setupAiUpload() {
  const input = document.getElementById('aiInput');
  
  input.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      const b64 = await fileToBase64(file);
      const compressed = await compressImage(b64, 800, 0.85);
      uploadImages.ai.push(compressed);
    }
    renderAiPreviews();
    input.value = '';
  });
}

function renderAiPreviews() {
  const container = document.getElementById('aiPreview');
  container.innerHTML = '';
  uploadImages.ai.forEach((src, i) => {
    const item = document.createElement('div');
    item.className = 'image-preview-item';
    item.innerHTML = `<img src="${src}" alt="AI过程${i+1}"><button class="remove-btn" data-ai-index="${i}">×</button>`;
    item.querySelector('.remove-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      uploadImages.ai.splice(i, 1);
      renderAiPreviews();
    });
    container.appendChild(item);
  });
}

// 类型切换 → 显示/隐藏 AI过程区域
function setupTypeToggle() {
  document.getElementById('workType').addEventListener('change', (e) => {
    const aiSection = document.getElementById('aiSection');
    aiSection.style.display = e.target.value === 'AIGC' ? 'block' : 'none';
    if (e.target.value !== 'AIGC') {
      uploadImages.ai = [];
      document.getElementById('aiPreview').innerHTML = '';
    }
  });
}

// 保存作品
async function handleSave() {
  const title = document.getElementById('workTitle').value.trim();
  const type = document.getElementById('workType').value;
  const desc = document.getElementById('workDesc').value.trim();

  if (!title) { alert('请输入作品名称'); return; }
  if (!uploadImages.cover) { alert('请上传作品主图'); return; }

  const work = {
    title,
    type,
    coverImage: uploadImages.cover,
    description: desc || '',
    detailImages: uploadImages.details,
    aiProcess: type === 'AIGC' ? uploadImages.ai : [],
    createdAt: Date.now()
  };

  await addWork(work);
  await refreshWorks();
  closeUploadPanel();
}

/* ---------- 详情弹窗 ---------- */
function openDetail(work) {
  const overlay = document.getElementById('detailOverlay');
  const panel = document.getElementById('detailPanel');
  
  // 主图
  document.getElementById('detailMainImage').src = work.coverImage || '';
  
  // 标题和标签
  document.getElementById('detailTitle').textContent = work.title;
  const tagEl = document.getElementById('detailTag');
  tagEl.textContent = work.type;
  tagEl.className = 'work-card-tag ' + getTagClass(work.type);

  // 日期
  document.getElementById('detailDate').textContent = formatDate(work.createdAt);

  // 设计说明
  const descEl = document.getElementById('detailDescription');
  if (work.description) {
    descEl.textContent = work.description;
    descEl.style.display = 'block';
  } else {
    descEl.style.display = 'none';
  }

  // 细节图
  const subGrid = document.getElementById('detailSubGrid');
  subGrid.innerHTML = '';
  if (work.detailImages && work.detailImages.length > 0) {
    document.getElementById('detailSubSection').style.display = 'block';
    work.detailImages.forEach(src => {
      const img = document.createElement('img');
      img.src = src;
      img.loading = 'lazy';
      img.addEventListener('click', () => openSubViewer(src));
      subGrid.appendChild(img);
    });
  } else {
    document.getElementById('detailSubSection').style.display = 'none';
  }

  // AI过程
  const aiGrid = document.getElementById('detailAiGrid');
  aiGrid.innerHTML = '';
  if (work.type === 'AIGC' && work.aiProcess && work.aiProcess.length > 0) {
    document.getElementById('detailAiSection').style.display = 'block';
    work.aiProcess.forEach(src => {
      const img = document.createElement('img');
      img.src = src;
      img.loading = 'lazy';
      img.addEventListener('click', () => openSubViewer(src));
      aiGrid.appendChild(img);
    });
  } else {
    document.getElementById('detailAiSection').style.display = 'none';
  }

  // 删除按钮
  document.getElementById('detailDeleteBtn').dataset.id = work.id;

  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
  panel.scrollTop = 0;
}

function closeDetail() {
  document.getElementById('detailOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

// 删除作品确认
async function handleDeleteWork() {
  if (!confirm('确定要删除这个作品吗？此操作不可撤销。')) return;
  const id = Number(document.getElementById('detailDeleteBtn').dataset.id);
  await deleteWork(id);
  await refreshWorks();
  closeDetail();
}

/* ---------- 子图查看器 ---------- */
function openSubViewer(src) {
  const viewer = document.getElementById('subImageViewer');
  viewer.querySelector('img').src = src;
  viewer.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeSubViewer() {
  document.getElementById('subImageViewer').classList.remove('open');
  document.body.style.overflow = '';
}

/* ---------- 分类筛选 ---------- */
function setupFilters() {
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      renderWorks(currentFilter);
    });
  });
}

/* ---------- 导航栏滚动效果 ---------- */
function setupNavScroll() {
  const nav = document.querySelector('.nav');
  const hero = document.querySelector('.hero');
  window.addEventListener('scroll', () => {
    const heroBottom = hero.offsetTop + hero.offsetHeight;
    nav.classList.toggle('scrolled', window.scrollY > heroBottom - 80);
  }, { passive: true });
}

/* ---------- 键盘快捷键 ---------- */
function setupKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (document.getElementById('subImageViewer').classList.contains('open')) {
        closeSubViewer();
      } else if (document.getElementById('detailOverlay').classList.contains('open')) {
        closeDetail();
      } else if (document.getElementById('uploadOverlay').classList.contains('open')) {
        closeUploadPanel();
      }
    }
  });
}

/* ---------- 刷新作品 ---------- */
async function refreshWorks() {
  currentWorks = await getAllWorks();
  renderWorks(currentFilter);
}

/* ---------- 初始化 ---------- */
async function init() {
  // 先检查 DB 是否可用
  // 检测发布模式
  if (detectPublishMode()) {
    const pubData = await loadPublishData();
    if (pubData && pubData.length > 0) {
      currentWorks = pubData;
      isPublishMode = true;
      renderWorks('all');
      createStars();
      setupFilters();
      setupNavScroll();
      setupKeyboard();
      document.getElementById('uploadTrigger').style.display = 'none';
      document.getElementById('uploadTriggerMobile').style.display = 'none';
      const delBtn = document.getElementById('detailDeleteBtn');
      if (delBtn) delBtn.style.display = 'none';
      document.getElementById('detailClose').addEventListener('click', closeDetail);
      document.getElementById('detailOverlay').addEventListener('click', (e) => {
        if (e.target === e.currentTarget) closeDetail();
      });
      document.getElementById('subImageViewer').addEventListener('click', (e) => {
        if (e.target === e.currentTarget) closeSubViewer();
      });
      document.querySelector('#subImageViewer .close-btn').addEventListener('click', closeSubViewer);
      return;
    }
  }
  try {
    await initDB();
  } catch(e) {
    console.warn('IndexedDB 不可用，将使用内存存储', e);
  }
  
  // 加载作品
  currentWorks = await getAllWorks();
  renderWorks('all');
  
  // 设置各功能
  setupCoverUpload();
  setupDetailsUpload();
  setupAiUpload();
  setupTypeToggle();
  setupFilters();
  setupNavScroll();
  setupKeyboard();
  
  // 面板开关
  document.getElementById('uploadTrigger').addEventListener('click', openUploadPanel);
  document.getElementById('uploadTriggerMobile').addEventListener('click', openUploadPanel);
  document.getElementById('uploadClose').addEventListener('click', closeUploadPanel);
  document.getElementById('uploadCancel').addEventListener('click', closeUploadPanel);
  document.getElementById('uploadSave').addEventListener('click', handleSave);
  document.getElementById('detailClose').addEventListener('click', closeDetail);
  document.getElementById('detailOverlay').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeDetail();
  });
  
  // 子图查看器关闭
  document.getElementById('subImageViewer').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeSubViewer();
  });
  document.querySelector('#subImageViewer .close-btn').addEventListener('click', closeSubViewer);
  
  // 删除按钮
  document.getElementById('detailDeleteBtn').addEventListener('click', handleDeleteWork);
  document.getElementById('exportBtn').addEventListener('click', handleExport);
  createStars();
}

// 等 DOM 加载完成
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}


/* ---------- 生成星光 ---------- */
function createStars() {
  const container = document.getElementById('stars');
  if (!container) return;
  const count = 60;
  for (let i = 0; i < count; i++) {
    const star = document.createElement('div');
    star.className = 'star';
    const size = 1 + Math.random() * 2;
    star.style.cssText = `
      left: ${Math.random() * 100}%;
      top: ${Math.random() * 100}%;
      width: ${size}px;
      height: ${size}px;
      --delay: ${Math.random() * 5}s;
      --duration: ${2 + Math.random() * 3}s;
      opacity: ${0.3 + Math.random() * 0.5};
    `;
    container.appendChild(star);
  }
}

/* ---------- 导出 works.json ---------- */
async function handleExport() {
  if (isPublishMode) {
    alert('发布模式下不可导出');
    return;
  }
  currentWorks = await getAllWorks();
  if (currentWorks.length === 0) {
    alert('还没有作品，先上传一些再导出吧');
    return;
  }
  const exportData = {
    title: '关键作品集',
    author: '关键',
    updatedAt: new Date().toISOString(),
    works: currentWorks
  };
  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'works.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  alert('works.json 已下载！把它放到 portfolio 文件夹里，推送到 GitHub Pages 即可发布。');
}
