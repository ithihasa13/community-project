import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, addDoc, getDocs, doc, updateDoc, deleteDoc, serverTimestamp, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAZknLnRSwTqILM7DVnpLLWz9Cb4tlcAOk",
  authDomain: "community-library-619ce.firebaseapp.com",
  projectId: "community-library-619ce",
  storageBucket: "community-library-619ce.firebasestorage.app",
  messagingSenderId: "1099423024653",
  appId: "1:1099423024653:web:c9e1da51fb25b75f2a7744"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let allCopies = [];
let donationRequests = [];
let myDonationRequests = [];
let donationRequestsLoadError = "";
let noticeRequests = [];
let waitlistEntries = [];
let reservations = [];
let activeInspectLateFine = 0;
const BOOK_COVER_CACHE_KEY = "communityLibraryBookCoverCache";
const bookCoverCache = new Map();
const pendingBookCoverLookups = new Map();
let bookCoverCacheLoaded = false;
let openLibraryLookupQueue = Promise.resolve();
let lastOpenLibraryLookupAt = 0;
let catalogCoverObserver = null;

const LOAN_DAYS = 14;
const LATE_FEE_PER_DAY = 10;

const LIBRARIAN_EMAILS = [
  "librarian@gmail.com"
];

const DEMO_RECOMMENDATIONS = [
  {
    title: "Make Time",
    author: "Jake Knapp & John Zeratsky",
    category: "Self-Help & Biography",
    description: "A practical guide to creating more focus and space for what matters.",
    reason: "A focused read for building better study habits.",
    coverStyle: "sand"
  },
  {
    title: "Think Like a Programmer",
    author: "V. Anton Spraul",
    category: "Computer Science",
    description: "Learn to approach programming problems with clearer, more creative thinking.",
    reason: "A great next step for curious problem-solvers.",
    coverStyle: "blue"
  },
  {
    title: "The Anthropocene Reviewed",
    author: "John Green",
    category: "Literature & Classics",
    description: "Thoughtful essays that find wonder in the ordinary details of life.",
    reason: "A thoughtful pick for your next reading break.",
    coverStyle: "rose"
  }
];

const normalizeEmail = (email) => (email || "").trim().toLowerCase();
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
})[character]);

const isPendingReturn = (copy) => copy.status === "Pending Return";

const canInspectReturn = (copy) => {
  return Boolean(currentUser && copy && isLibrarian());
};

const isLibrarian = () => {
  if (!currentUser) return false;
  return LIBRARIAN_EMAILS.some(email => normalizeEmail(email) === normalizeEmail(currentUser.email));
};

// Pre-populated Starter Books (Includes duplicate copies of library textbooks)
const INITIAL_STARTER_BOOKS = [
  { title: "Data Structures and Algorithms", author: "Narasimha Karumanchi", category: "Computer Science", section: "Library", type: "Library Loan", condition: "Good", location: "Main Library Desk - Shelf CS-01", cover: "https://covers.openlibrary.org/b/id/8231856-M.jpg" },
  { title: "Data Structures and Algorithms", author: "Narasimha Karumanchi", category: "Computer Science", section: "Library", type: "Library Loan", condition: "Like New", location: "Main Library Desk - Shelf CS-01 (Copy 2)", cover: "https://covers.openlibrary.org/b/id/8231856-M.jpg" },
  { title: "Clean Code", author: "Robert C. Martin", category: "Computer Science", section: "Library", type: "Library Loan", condition: "Good", location: "Main Library Desk - Shelf CS-04", cover: "https://covers.openlibrary.org/b/id/12818862-M.jpg" },
  { title: "Concepts of Physics", author: "H.C. Verma", category: "Engineering & Science", section: "Library", type: "Library Loan", condition: "Good", location: "Main Library Desk - Shelf PHY-02", cover: "https://covers.openlibrary.org/b/id/10523482-M.jpg" },
  { title: "Concepts of Physics", author: "H.C. Verma", category: "Engineering & Science", section: "Library", type: "Library Loan", condition: "Fair", location: "Main Library Desk - Shelf PHY-02 (Copy 2)", cover: "https://covers.openlibrary.org/b/id/10523482-M.jpg" },
  { title: "Discrete Mathematics and Its Applications", author: "Kenneth H. Rosen", category: "Engineering & Science", section: "Library", type: "Library Loan", condition: "Good", location: "Main Library Desk - Shelf MAT-03", cover: "https://covers.openlibrary.org/b/id/8259443-M.jpg" },
  { title: "Wings of Fire", author: "A.P.J. Abdul Kalam", category: "Self-Help & Biography", section: "Donated", type: "Permanent Donation", condition: "Good", location: "Donor Desk: Room 204, Hostel Block B", cover: "https://covers.openlibrary.org/b/id/8235116-M.jpg" },
  { title: "Atomic Habits", author: "James Clear", category: "Self-Help & Biography", section: "Donated", type: "Book Exchange", condition: "Like New", location: "Donor Desk: Student Canteen Noticeboard", cover: "https://covers.openlibrary.org/b/id/12539702-M.jpg" }
];

const DONATED_CATEGORY_SEEDS = {
  "Computer Science": [
    { title: "Introduction to Algorithms", author: "Thomas H. Cormen" },
    { title: "JavaScript: The Good Parts", author: "Douglas Crockford" },
    { title: "Python Crash Course", author: "Eric Matthes" },
    { title: "The Pragmatic Programmer", author: "David Thomas and Andrew Hunt" },
    { title: "Design Patterns", author: "Erich Gamma" }
  ],
  "Engineering & Science": [
    { title: "The Feynman Lectures on Physics", author: "Richard P. Feynman" },
    { title: "Engineering Mechanics", author: "J. L. Meriam" },
    { title: "A Brief History of Time", author: "Stephen Hawking" },
    { title: "The Elegant Universe", author: "Brian Greene" },
    { title: "Mechanical Engineering Handbook", author: "Myer Kutz" }
  ],
  "Self-Help & Biography": [
    { title: "Wings of Fire", author: "A.P.J. Abdul Kalam" },
    { title: "Atomic Habits", author: "James Clear" },
    { title: "The 7 Habits of Highly Effective People", author: "Stephen R. Covey" },
    { title: "Ikigai", author: "Hector Garcia and Francesc Miralles" },
    { title: "Steve Jobs", author: "Walter Isaacson" }
  ],
  "Fiction & General": [
    { title: "The Alchemist", author: "Paulo Coelho" },
    { title: "To Kill a Mockingbird", author: "Harper Lee" },
    { title: "The Hobbit", author: "J.R.R. Tolkien" },
    { title: "The Kite Runner", author: "Khaled Hosseini" },
    { title: "Malgudi Days", author: "R.K. Narayan" }
  ],
  "Children & Young Adult": [
    { title: "Harry Potter and the Philosopher's Stone", author: "J.K. Rowling" },
    { title: "Matilda", author: "Roald Dahl" },
    { title: "The Chronicles of Narnia", author: "C.S. Lewis" },
    { title: "Charlotte's Web", author: "E.B. White" },
    { title: "Wonder", author: "R.J. Palacio" }
  ],
  "History & Culture": [
    { title: "Sapiens", author: "Yuval Noah Harari" },
    { title: "Guns, Germs, and Steel", author: "Jared Diamond" },
    { title: "India After Gandhi", author: "Ramachandra Guha" },
    { title: "The Discovery of India", author: "Jawaharlal Nehru" },
    { title: "A People's History of the World", author: "Chris Harman" }
  ],
  "Business & Finance": [
    { title: "The Lean Startup", author: "Eric Ries" },
    { title: "Rich Dad Poor Dad", author: "Robert T. Kiyosaki" },
    { title: "The Intelligent Investor", author: "Benjamin Graham" },
    { title: "Good to Great", author: "Jim Collins" },
    { title: "Zero to One", author: "Peter Thiel" }
  ],
  "Literature & Classics": [
    { title: "Pride and Prejudice", author: "Jane Austen" },
    { title: "Jane Eyre", author: "Charlotte Bronte" },
    { title: "Crime and Punishment", author: "Fyodor Dostoevsky" },
    { title: "The Great Gatsby", author: "F. Scott Fitzgerald" },
    { title: "Wuthering Heights", author: "Emily Bronte" }
  ],
  "Health & Wellness": [
    { title: "The Healing Power of Nature", author: "Dr. R. S. Dhabale" },
    { title: "Why We Sleep", author: "Matthew Walker" },
    { title: "The Psychology of Money", author: "Morgan Housel" },
    { title: "The Body Keeps the Score", author: "Bessel van der Kolk" },
    { title: "Eat, Drink, and Be Healthy", author: "Walter Willett" }
  ]
};

const LIBRARY_SYLLABUS_SEEDS = [
  { title: "Physics Part I (Class XI)", author: "NCERT", category: "Engineering & Science" },
  { title: "Physics Part II (Class XI)", author: "NCERT", category: "Engineering & Science" },
  { title: "Physics Part I (Class XII)", author: "NCERT", category: "Engineering & Science" },
  { title: "Physics Part II (Class XII)", author: "NCERT", category: "Engineering & Science" },
  { title: "Chemistry Part I (Class XI)", author: "NCERT", category: "Engineering & Science" },
  { title: "Chemistry Part II (Class XII)", author: "NCERT", category: "Engineering & Science" },
  { title: "Mathematics Part I (Class XI)", author: "NCERT", category: "Engineering & Science" },
  { title: "Mathematics Part II (Class XII)", author: "NCERT", category: "Engineering & Science" },
  { title: "Biology (Class XII)", author: "NCERT", category: "Engineering & Science" },
  { title: "Accountancy Part I (Class XI)", author: "NCERT", category: "Business & Finance" },
  { title: "Business Studies Part I (Class XII)", author: "NCERT", category: "Business & Finance" },
  { title: "Hornbill: English Core (Class XI)", author: "NCERT", category: "Literature & Classics" }
];

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  const emailDisplay = document.getElementById("userEmailDisplay");
  const authBtn = document.getElementById("authNavBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  const roleBadge = document.getElementById("roleBadge");

  const searchInput = document.getElementById("searchInput");
  const availabilityFilter = document.getElementById("availabilityFilter");
  const categoryFilter = document.getElementById("categoryFilter");
  if (searchInput) searchInput.value = "";
  if (availabilityFilter) availabilityFilter.value = "ALL";
  if (categoryFilter) categoryFilter.value = "ALL";

  if (user) {
    emailDisplay.textContent = user.email;
    emailDisplay.classList.remove("d-none");
    logoutBtn.classList.remove("d-none");
    authBtn.classList.add("d-none");
    if (isLibrarian()) roleBadge.classList.remove("d-none");
    else roleBadge.classList.add("d-none");
  } else {
    emailDisplay.classList.add("d-none");
    logoutBtn.classList.add("d-none");
    roleBadge.classList.add("d-none");
    document.getElementById("fineBadge").classList.add("d-none");
    document.getElementById("authEmail").value = "";
    document.getElementById("authPassword").value = "";
    document.getElementById("authError").textContent = "";
    authBtn.classList.remove("d-none");
  }
  const studentPanel = document.getElementById("studentAccountPanel");
  const librarianPanel = document.getElementById("librarianFinePanel");
  const pendingPanel = document.getElementById("librarianPendingPanel");
  const donationPanel = document.getElementById("librarianDonationPanel");
  const studentHistoryPanel = document.getElementById("librarianStudentPanel");
  const accountSidebar = document.getElementById("accountSidebar");
  if (studentPanel) studentPanel.classList.toggle("d-none", !user || isLibrarian());
  if (librarianPanel) librarianPanel.classList.toggle("d-none", !isLibrarian());
  if (pendingPanel) pendingPanel.classList.toggle("d-none", !isLibrarian());
  if (donationPanel) donationPanel.classList.toggle("d-none", !isLibrarian());
  if (studentHistoryPanel) studentHistoryPanel.classList.toggle("d-none", !isLibrarian());
  if (accountSidebar) accountSidebar.classList.toggle("d-none", !user);
  buildAccountNavigation();
  setWorkspaceView("catalog");
  await initializeAndLoadBooks();
});

window.setWorkspaceView = (viewName) => {
  const studentViews = ["studentAccount"];
  const librarianViews = ["returnQueue", "donationRequests", "studentHistory", "fineCollection"];
  const authorized = viewName === "catalog"
    || viewName === "noticeBoard"
    || (currentUser && !isLibrarian() && studentViews.includes(viewName))
    || (isLibrarian() && (librarianViews.includes(viewName) || viewName === "noticeRequests"));
  if (!authorized) viewName = "catalog";

  document.querySelectorAll(".workspace-view").forEach(view => {
    const active = view.dataset.workspaceView === viewName;
    view.hidden = !active;
    view.classList.toggle("d-none", !active);
  });
  document.querySelectorAll(".sidebar-link[data-view]").forEach(link => {
    if (link.dataset.view === viewName) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  const submitNoticeBtn = document.getElementById("submitNoticeBtn");
  if (submitNoticeBtn) submitNoticeBtn.classList.toggle("d-none", !currentUser || isLibrarian());
  if (viewName === "noticeBoard" || viewName === "noticeRequests") renderApprovedNotices();
};

function buildAccountNavigation() {
  const sidebar = document.getElementById("accountSidebar");
  const nav = document.getElementById("accountNavigation");
  const title = document.getElementById("sidebarRoleTitle");
  if (!sidebar || !nav || !currentUser) return;

  const returnCount = allCopies.filter(copy => copy.status === "Pending Return").length;
  const requestCount = donationRequests.filter(request => request.status !== "Reviewed").length;
  const items = isLibrarian()
    ? [
        ["catalog", "Book catalog"],
        ["noticeBoard", "Notice board"],
        ["noticeRequests", "Notice approvals", noticeRequests.filter(item => item.status === "Pending").length],
        ["returnQueue", "Return inspections", returnCount],
        ["donationRequests", "Donation requests", requestCount],
        ["studentHistory", "Student history"],
        ["fineCollection", "Fine collection"]
      ]
    : [
        ["catalog", "Book catalog"],
        ["noticeBoard", "Notice board"],
        ["studentAccount", "My account"]
      ];

  title.textContent = isLibrarian() ? "Librarian workspace" : "Student workspace";
  nav.innerHTML = items.map(([view, label, count]) => `
    <button type="button" class="sidebar-link" data-view="${view}" onclick="setWorkspaceView('${view}')">
      <span>${label}</span>${count > 0 ? `<span class="badge bg-light text-dark">${count}</span>` : ""}
    </button>
  `).join("");

  if (!isLibrarian()) {
    nav.insertAdjacentHTML("beforeend", `
      <button type="button" class="sidebar-link" data-bs-toggle="modal" data-bs-target="#donateModal">
        <span>Donate a book</span><span aria-hidden="true">+</span>
      </button>
    `);
  }
}

window.clearAuthFields = () => {
  document.getElementById("authEmail").value = "";
  document.getElementById("authPassword").value = "";
  document.getElementById("authError").textContent = "";
};

window.signupUser = async () => {
  const email = document.getElementById("authEmail").value.trim();
  const pass = document.getElementById("authPassword").value;
  try {
    await createUserWithEmailAndPassword(auth, email, pass);
    bootstrap.Modal.getInstance(document.getElementById("authModal")).hide();
    window.clearAuthFields();
  } catch (err) {
    document.getElementById("authError").textContent = err.message;
  }
};

window.loginUser = async () => {
  const email = document.getElementById("authEmail").value.trim();
  const pass = document.getElementById("authPassword").value;
  try {
    await signInWithEmailAndPassword(auth, email, pass);
    bootstrap.Modal.getInstance(document.getElementById("authModal")).hide();
    window.clearAuthFields();
  } catch (err) {
    document.getElementById("authError").textContent = err.message;
  }
};

window.logoutUser = async () => {
  const logoutButton = document.getElementById("logoutBtn");
  if (logoutButton) logoutButton.disabled = true;
  try {
    await signOut(auth);
    window.clearAuthFields();
  } catch (error) {
    console.error("Could not log out:", error);
    alert(`Could not log out: ${error.message}`);
  } finally {
    if (logoutButton) logoutButton.disabled = false;
  }
};

async function ensureDonatedCategoryCoverage() {
  if (!isLibrarian()) return;
  const snapshot = await getDocs(collection(db, "books"));
  const docs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

  for (const [category, seeds] of Object.entries(DONATED_CATEGORY_SEEDS)) {
    let count = docs.filter(doc => doc.section === "Donated" && doc.category === category).length;

    for (const seed of seeds) {
      if (count >= 5) break;
      const titleExists = docs.some(doc =>
        doc.section === "Donated" &&
        doc.category === category &&
        normalizeEmail(doc.title) === normalizeEmail(seed.title)
      );
      if (titleExists) continue;

      const newDoc = {
        ...seed,
        category,
        section: "Donated",
        type: "Community Borrow",
        condition: "Good",
        location: "Community Donor Desk",
        cover: `https://via.placeholder.com/150x220?text=${encodeURIComponent(seed.title)}`,
        status: "Available",
        ownerEmail: "community.donor@library.com",
        borrowerEmail: "",
        dueDate: 0,
        finesAccrued: 0,
        finePaid: false,
        finePaidAt: 0,
        finePaidBy: "",
        createdAt: serverTimestamp()
      };

      const result = await addDoc(collection(db, "books"), newDoc);
      docs.push({ id: result.id, ...newDoc });
      count += 1;
    }
  }

  const freshSnap = await getDocs(collection(db, "books"));
  allCopies = freshSnap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function ensureLibrarySyllabusCoverage() {
  if (!isLibrarian()) return;
  const snapshot = await getDocs(collection(db, "books"));
  const docs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

  for (const seed of LIBRARY_SYLLABUS_SEEDS) {
    const alreadyExists = docs.some(copy =>
      copy.section === "Library" && normalizeEmail(copy.title) === normalizeEmail(seed.title)
    );
    if (alreadyExists) continue;

    const newCopy = {
      ...seed,
      section: "Library",
      type: "Library Loan",
      condition: "Good",
      location: "Main Library Desk",
      cover: "https://via.placeholder.com/150x220?text=NCERT+Textbook",
      status: "Available",
      ownerEmail: LIBRARIAN_EMAILS[0],
      borrowerEmail: "",
      dueDate: 0,
      finesAccrued: 0,
      finePaid: false,
      finePaidAt: 0,
      finePaidBy: "",
      createdAt: serverTimestamp()
    };
    const result = await addDoc(collection(db, "books"), newCopy);
    docs.push({ id: result.id, ...newCopy });
  }

  allCopies = docs;
}

async function loadWorkspaceData() {
  try {
    if (isLibrarian()) {
      const noticeSnapshot = await getDocs(collection(db, "noticeRequests"));
      noticeRequests = noticeSnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    } else if (currentUser) {
      const noticeSnapshot = await getDocs(query(collection(db, "noticeRequests"), where("status", "==", "Approved")));
      noticeRequests = noticeSnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    } else {
      noticeRequests = [];
    }
  } catch (error) {
    console.error("Could not load notice requests:", error);
    noticeRequests = [];
  }

  if (currentUser) {
    try {
      const waitlistSnapshot = await getDocs(collection(db, "waitlist"));
      waitlistEntries = waitlistSnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (error) {
      console.error("Could not load waitlist:", error);
      waitlistEntries = [];
    }

    try {
      const reservationSnapshot = await getDocs(collection(db, "reservations"));
      reservations = reservationSnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (error) {
      console.error("Could not load reservations:", error);
      reservations = [];
    }
  } else {
    waitlistEntries = [];
    reservations = [];
  }
}

// Automatically seed starter books once if the database has no sectioned books yet
async function initializeAndLoadBooks() {
  const grid = document.getElementById("booksGrid");
  try {
    const snapshot = await getDocs(collection(db, "books"));
    let docs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    const hasSectionedBooks = docs.some(b => b.section === "Library" || b.section === "Donated");

    if (!hasSectionedBooks && isLibrarian()) {
      for (const item of INITIAL_STARTER_BOOKS) {
        await addDoc(collection(db, "books"), {
          ...item,
          status: "Available",
          ownerEmail: item.section === "Library" ? LIBRARIAN_EMAILS[0] : "community.donor@library.com",
          borrowerEmail: "",
          dueDate: 0,
          finesAccrued: 0,
          finePaid: false,
          finePaidAt: 0,
          finePaidBy: "",
          createdAt: serverTimestamp()
        });
      }
      const freshSnap = await getDocs(collection(db, "books"));
      docs = freshSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    }
    allCopies = docs;

    if (isLibrarian()) {
      try {
        await ensureLibrarySyllabusCoverage();
        await ensureDonatedCategoryCoverage();
        const requestSnapshot = await getDocs(collection(db, "donationRequests"));
        donationRequests = requestSnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        donationRequestsLoadError = "";
      } catch (error) {
        console.error("Could not load librarian donation data:", error);
        donationRequests = [];
        donationRequestsLoadError = "Donation requests are unavailable. Publish the Firestore rules from firestore.rules to enable this section.";
      }
    } else {
      donationRequests = [];
      donationRequestsLoadError = "";
      if (currentUser) {
        try {
          const ownRequests = await getDocs(query(
            collection(db, "donationRequests"),
            where("donorEmail", "==", currentUser.email)
          ));
          myDonationRequests = ownRequests.docs.map(d => ({ id: d.id, ...d.data() }));
        } catch (error) {
          console.error("Could not load student donation history:", error);
          myDonationRequests = [];
        }
      } else {
        myDonationRequests = [];
      }
    }

    await loadWorkspaceData();
    buildAccountNavigation();
    updateUserFineBadge();
    renderCatalog();
  } catch (error) {
    console.error("Could not load the library catalog:", error);
    grid.innerHTML = `<div class="col-12 text-center py-5 text-danger">Could not load the library catalog. Check the Firebase connection and Firestore rules.</div>`;
  }
}

function calculateLateFine(dueDateMs) {
  if (!dueDateMs || Date.now() <= dueDateMs) return 0;
  const overdueDays = Math.ceil((Date.now() - dueDateMs) / (1000 * 60 * 60 * 24));
  return overdueDays * LATE_FEE_PER_DAY;
}

function updateUserFineBadge() {
  const badge = document.getElementById("fineBadge");
  if (!currentUser) return badge.classList.add("d-none");

  let totalFines = 0;
  allCopies.forEach(copy => {
    if (normalizeEmail(copy.borrowerEmail) === normalizeEmail(currentUser.email) && copy.status !== "Available" && !copy.finePaid) {
      totalFines += Math.max(0, calculateLateFine(copy.dueDate) - Number(copy.paidLateFineAmount || 0));
    }
    if (normalizeEmail(copy.lastFinedUser) === normalizeEmail(currentUser.email) && copy.finesAccrued && !copy.finePaid) {
      totalFines += copy.finesAccrued;
    }
  });

  if (totalFines > 0) {
    badge.textContent = `Fines Due: ₹${totalFines}`;
    badge.classList.remove("d-none");
  } else {
    badge.classList.add("d-none");
  }

  renderAccountSections();
}

// Group identical books (same title + author + section) to track multiple copies
function groupBooksByTitle(copies) {
  const map = new Map();
  copies.forEach(copy => {
    const section = copy.section || "Donated";
    const key = `${section}::${copy.title.trim().toLowerCase()}::${copy.author.trim().toLowerCase()}`;
    if (!map.has(key)) {
      map.set(key, {
        title: copy.title,
        author: copy.author,
        category: copy.category || "General",
        section: section,
        type: copy.type || "Community Borrow",
        cover: copy.cover,
        copies: []
      });
    }
    map.get(key).copies.push(copy);
  });
  return Array.from(map.values());
}

const normalizeCoverText = (value) => String(value || "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/[^a-z0-9]/g, "");

function getBookCoverCacheKey(title, author) {
  return `${normalizeCoverText(title)}::${normalizeCoverText(author)}`;
}

function loadBookCoverCache() {
  if (bookCoverCacheLoaded) return;
  bookCoverCacheLoaded = true;

  try {
    const saved = JSON.parse(localStorage.getItem(BOOK_COVER_CACHE_KEY) || "{}");
    Object.entries(saved).forEach(([key, cover]) => {
      if (cover === null || typeof cover === "string") bookCoverCache.set(key, cover);
    });
  } catch (error) {
    console.warn("Could not load cached book covers:", error);
  }
}

function saveBookCoverCache(key, cover) {
  bookCoverCache.set(key, cover);
  try {
    localStorage.setItem(BOOK_COVER_CACHE_KEY, JSON.stringify(Object.fromEntries(bookCoverCache)));
  } catch (error) {
    console.warn("Could not save cached book covers:", error);
  }
}

function lookupOpenLibraryCover(title, author) {
  loadBookCoverCache();
  const key = getBookCoverCacheKey(title, author);
  if (bookCoverCache.has(key)) return Promise.resolve(bookCoverCache.get(key));
  if (pendingBookCoverLookups.has(key)) return pendingBookCoverLookups.get(key);

  const lookup = openLibraryLookupQueue.then(async () => {
    const wait = Math.max(0, 1000 - (Date.now() - lastOpenLibraryLookupAt));
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    lastOpenLibraryLookupAt = Date.now();

    const params = new URLSearchParams({
      title,
      author,
      limit: "10",
      fields: "title,author_name,cover_i"
    });
    const response = await fetch(`https://openlibrary.org/search.json?${params}`);
    if (!response.ok) throw new Error(`Open Library returned ${response.status}`);

    const results = await response.json();
    const targetTitle = normalizeCoverText(title);
    const targetAuthor = normalizeCoverText(author);
    const matches = (Array.isArray(results.docs) ? results.docs : []).filter(book =>
      book.cover_i && normalizeCoverText(book.title) === targetTitle
    );
    const match = matches.find(book =>
      Array.isArray(book.author_name) &&
      targetAuthor &&
      book.author_name.some(name => {
        const candidateAuthor = normalizeCoverText(name);
        return candidateAuthor.includes(targetAuthor) || targetAuthor.includes(candidateAuthor);
      })
    );
    const cover = match
      ? `https://covers.openlibrary.org/b/id/${match.cover_i}-M.jpg`
      : null;

    saveBookCoverCache(key, cover);
    return cover;
  }).catch(error => {
    console.warn(`Could not find a cover for "${title}":`, error);
    return null;
  }).finally(() => {
    pendingBookCoverLookups.delete(key);
  });

  pendingBookCoverLookups.set(key, lookup);
  openLibraryLookupQueue = lookup.then(() => undefined);
  return lookup;
}

function setBookCoverImage(image, cover) {
  if (!cover || !image.isConnected) return;
  image.onerror = () => {
    image.onerror = null;
    if (image.dataset.coverFallback) image.src = image.dataset.coverFallback;
  };
  image.src = cover;
}

function loadVisibleBookCovers(grid) {
  if (catalogCoverObserver) catalogCoverObserver.disconnect();
  const images = Array.from(grid.querySelectorAll("img[data-cover-title]"));
  if (images.length === 0) return;

  const loadImage = (image) => {
    const { coverTitle: title, coverAuthor: author } = image.dataset;
    loadBookCoverCache();
    const key = getBookCoverCacheKey(title, author);
    if (bookCoverCache.has(key)) {
      setBookCoverImage(image, bookCoverCache.get(key));
      return;
    }
    lookupOpenLibraryCover(title, author).then(cover => setBookCoverImage(image, cover));
  };

  if (typeof IntersectionObserver === "undefined") {
    images.forEach(loadImage);
    return;
  }

  catalogCoverObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      catalogCoverObserver.unobserve(entry.target);
      loadImage(entry.target);
    });
  }, { rootMargin: "160px" });

  images.forEach(image => catalogCoverObserver.observe(image));
}

window.renderCatalog = () => {
  const searchInput = document.getElementById("searchInput");
  let search = searchInput.value.trim().toLowerCase();
  if (search.includes("@") || search.includes("gmail")) {
    searchInput.value = "";
    search = "";
  }
  const availFilter = document.getElementById("availabilityFilter").value;
  const catFilter = document.getElementById("categoryFilter").value;

  const groupedAll = groupBooksByTitle(allCopies);
  document.getElementById("count-all").textContent = groupedAll.length;

  const filteredGroups = groupedAll.filter(group => {
    const matchesSearch = group.title.toLowerCase().includes(search) || group.author.toLowerCase().includes(search);
    const matchesCat = catFilter === "ALL" || group.category === catFilter;

    const availableCopies = group.copies.filter(c => c.status === "Available");

    if (availFilter === "AVAILABLE" && availableCopies.length === 0) return false;

    return matchesSearch && matchesCat;
  });

  const grid = document.getElementById("booksGrid");
  if (catalogCoverObserver) catalogCoverObserver.disconnect();
  if (filteredGroups.length === 0) {
    const emptyMessage = "No books found matching your search and filters.";
    grid.innerHTML = `<div class="col-12 text-center py-5 text-muted">${emptyMessage}</div>`;
    return;
  }

  grid.innerHTML = filteredGroups.map(group => {
    const totalCopies = group.copies.length;
    const availableCopies = group.copies.filter(c => c.status === "Available");
    const myBorrowedCopy = currentUser ? group.copies.find(c => normalizeEmail(c.borrowerEmail) === normalizeEmail(currentUser.email) && c.status !== "Available") : null;
    const pendingCopy = group.copies.find(c => isPendingReturn(c) && canInspectReturn(c));
    const myOwnedAvailableCopy = currentUser ? group.copies.find(c => normalizeEmail(c.ownerEmail) === normalizeEmail(currentUser.email) && c.status === "Available") : null;

    // Due Date & Fine Warning for Borrower
    let dueHTML = "";
    if (myBorrowedCopy && myBorrowedCopy.dueDate) {
      const dueStr = new Date(myBorrowedCopy.dueDate).toLocaleDateString();
      const lateFine = myBorrowedCopy.finePaid ? 0 : Math.max(0, calculateLateFine(myBorrowedCopy.dueDate) - Number(myBorrowedCopy.paidLateFineAmount || 0));
      dueHTML = lateFine > 0
        ? `<div class="alert alert-danger py-1 px-2 small mb-2">Overdue! Due: ${dueStr} • Late Fine: ₹${lateFine}</div>`
        : `<div class="alert alert-info py-1 px-2 small mb-2">Return By: <strong>${dueStr}</strong> (14-day limit)</div>`;
    }

    // Smart Action Button Logic
    let actionButton = "";
    if (!currentUser) {
      actionButton = `<button class="btn btn-outline-secondary btn-sm w-100" disabled>Login to Borrow</button>`;
    } else if (pendingCopy) {
      actionButton = `<button class="btn btn-warning btn-sm w-100 fw-semibold" onclick="openInspectModal('${pendingCopy.id}')">Verify Return & Inspect</button>`;
    } else if (myBorrowedCopy) {
      if (myBorrowedCopy.status === "Pending Return") {
        actionButton = `<button class="btn btn-secondary btn-sm w-100" disabled>Awaiting Librarian Inspection...</button>`;
      } else {
        actionButton = `<button class="btn btn-outline-primary btn-sm w-100 fw-semibold" onclick="requestReturn('${myBorrowedCopy.id}')">Request Return (Hand Over Book)</button>`;
      }
    } else if (isLibrarian()) {
      actionButton = "";
    } else if (availableCopies.length > 0 && availableCopies[0].ownerEmail !== currentUser.email) {
      const availableCopy = availableCopies[0];
      const reservation = reservations.find(item =>
        item.copyId === availableCopy.id &&
        item.status === "Reserved" &&
        Number(item.expiresAt) > Date.now()
      );
      actionButton = reservation && normalizeEmail(reservation.userEmail) === normalizeEmail(currentUser.email)
        ? `<button class="btn btn-indigo btn-sm w-100 fw-semibold" onclick="borrowBook('${availableCopy.id}')">Collect Reserved Copy</button>`
        : reservation
          ? `<button class="btn btn-secondary btn-sm w-100" disabled>Reserved for Pickup</button>`
          : `<div class="d-grid gap-2"><button class="btn btn-indigo btn-sm fw-semibold" onclick="borrowBook('${availableCopy.id}')">Borrow Copy (${availableCopies.length} left)</button><button class="btn btn-outline-primary btn-sm" onclick="reserveBook('${availableCopy.id}')">Reserve for Pickup</button></div>`;
    } else if (myOwnedAvailableCopy) {
      actionButton = `<button class="btn btn-outline-secondary btn-sm w-100" disabled>Your Listed Copy (${availableCopies.length}/${totalCopies} Avail)</button>`;
    } else {
      const waitKey = `${normalizeEmail(group.title)}|${normalizeEmail(group.author)}|${normalizeEmail(group.section)}`;
      const waitEntry = waitlistEntries.find(item => item.waitKey === waitKey && normalizeEmail(item.userEmail) === normalizeEmail(currentUser.email));
      actionButton = waitEntry
        ? `<button class="btn btn-secondary btn-sm w-100" onclick="leaveWaitlist('${waitEntry.id}')">Leave Waitlist (#${waitlistEntries.filter(item => item.waitKey === waitKey && item.status === "Waiting").length})</button>`
        : `<button class="btn btn-outline-primary btn-sm w-100" onclick="joinWaitlist('${waitKey}')">Join Waitlist (${waitlistEntries.filter(item => item.waitKey === waitKey && item.status === "Waiting").length})</button>`;
    }

    return `
      <div class="col-sm-6 col-md-4 col-lg-3">
        <div class="card book-card">
          <img src="${escapeHtml(group.cover || "")}" class="card-img-top book-cover" alt="Cover of ${escapeHtml(group.title)}" loading="lazy" ${group.cover?.includes("via.placeholder.com") ? `data-cover-title="${escapeHtml(group.title)}" data-cover-author="${escapeHtml(group.author)}" data-cover-fallback="${escapeHtml(group.cover)}"` : ""}>
          <div class="card-body d-flex flex-column">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <span class="badge ${availableCopies.length > 0 ? 'bg-success' : 'bg-danger'}">
                ${availableCopies.length} of ${totalCopies} Available
              </span>
            </div>
            <h6 class="card-title fw-bold mb-1">${group.title}</h6>
            <p class="text-muted small mb-1">By ${group.author}</p>
            <p class="small mb-2 text-secondary">${group.category}</p>
            ${isLibrarian() && group.copies.some(c => c.status !== "Available" && c.borrowerEmail) ? `<div class="alert alert-warning py-1 px-2 small mb-2"><strong>Borrower:</strong> ${group.copies.find(c => c.status !== "Available" && c.borrowerEmail)?.borrowerEmail}</div>` : ""}
            ${dueHTML}
            <div class="mt-auto">${actionButton}</div>
          </div>
        </div>
      </div>
    `;
  }).join("");
  loadVisibleBookCovers(grid);
};

window.reserveBook = async (copyId) => {
  if (!currentUser) return alert("Please login to reserve a book.");
  const copy = allCopies.find(item => item.id === copyId);
  if (!copy || copy.status !== "Available") return alert("This copy is no longer available.");
  const existing = reservations.find(item =>
    item.copyId === copyId &&
    item.status === "Reserved" &&
    Number(item.expiresAt) > Date.now()
  );
  if (existing) return alert("This copy already has an active reservation.");

  try {
    await addDoc(collection(db, "reservations"), {
      copyId,
      title: copy.title,
      userEmail: currentUser.email,
      status: "Reserved",
      reservedAt: Date.now(),
      expiresAt: Date.now() + 48 * 60 * 60 * 1000,
      createdAt: serverTimestamp()
    });
    await initializeAndLoadBooks();
    alert("Book reserved. Collect it within 48 hours.");
  } catch (error) {
    console.error("Could not reserve book:", error);
    alert(`Could not reserve the book: ${error.message}`);
  }
};

window.joinWaitlist = async (waitKey) => {
  if (!currentUser) return alert("Please login to join the waitlist.");
  try {
    await addDoc(collection(db, "waitlist"), {
      waitKey,
      userEmail: currentUser.email,
      status: "Waiting",
      joinedAt: Date.now(),
      createdAt: serverTimestamp()
    });
    await initializeAndLoadBooks();
  } catch (error) {
    console.error("Could not join waitlist:", error);
    alert(`Could not join the waitlist: ${error.message}`);
  }
};

window.leaveWaitlist = async (entryId) => {
  try {
    await deleteDoc(doc(db, "waitlist", entryId));
    await initializeAndLoadBooks();
  } catch (error) {
    console.error("Could not leave waitlist:", error);
    alert(`Could not leave the waitlist: ${error.message}`);
  }
};

// Borrow a copy (sets 14-day timer)
window.borrowBook = async (copyId) => {
  if (!confirm("Borrow this book for 14 days? Late returns incur ₹10/day fine.")) return;
  const copy = allCopies.find(item => item.id === copyId);
  if (!copy || copy.status !== "Available") return alert("This copy is no longer available.");
  const activeReservation = reservations.find(item =>
    item.copyId === copyId &&
    item.status === "Reserved" &&
    Number(item.expiresAt) > Date.now()
  );
  if (activeReservation && normalizeEmail(activeReservation.userEmail) !== normalizeEmail(currentUser?.email)) {
    return alert("This copy is reserved for another student.");
  }
  const dueTimestamp = Date.now() + LOAN_DAYS * 24 * 60 * 60 * 1000;
  try {
    await updateDoc(doc(db, "books", copyId), {
      status: "Borrowed",
      borrowerEmail: currentUser.email,
      lastBorrowerEmail: currentUser.email,
      dueDate: dueTimestamp
    });
    if (activeReservation) {
      await updateDoc(doc(db, "reservations", activeReservation.id), {
        status: "Collected",
        collectedAt: Date.now()
      });
    }
    await initializeAndLoadBooks();
  } catch (err) {
    console.error("Could not borrow book:", err);
    alert(`Could not borrow the book: ${err.message}`);
  }
};

// Student initiates return -> Requires physical inspection by Librarian/Owner
window.requestReturn = async (copyId) => {
  if (!confirm("Have you handed the physical book back to the library desk/owner? This notifies them to inspect and verify your return.")) return;
  const copy = allCopies.find(c => c.id === copyId);
  if (!copy || normalizeEmail(copy.borrowerEmail) !== normalizeEmail(currentUser?.email)) {
    alert("Only the current borrower can request this return.");
    return;
  }
  try {
    await updateDoc(doc(db, "books", copyId), { status: "Pending Return" });
    await initializeAndLoadBooks();
  } catch (err) {
    console.error("Could not request book return:", err);
    alert(`Could not submit the return request: ${err.message}`);
  }
};

// Open Inspection Modal for Librarian / Donor
window.openInspectModal = (copyId) => {
  const copy = allCopies.find(c => c.id === copyId);
  if (!copy || !isPendingReturn(copy) || !canInspectReturn(copy)) {
    alert("This return is no longer pending or you are not authorized to inspect it.");
    initializeAndLoadBooks();
    return;
  }

  activeInspectLateFine = Math.max(
    0,
    calculateLateFine(copy.dueDate) - Number(copy.paidLateFineAmount || 0)
  );
  document.getElementById("inspectBookId").value = copyId;
  document.getElementById("inspectBookTitle").textContent = copy.title;
  document.getElementById("inspectBorrower").textContent = copy.borrowerEmail;
  document.getElementById("inspectLateFine").textContent = `₹${activeInspectLateFine}`;
  document.getElementById("inspectCondition").value = "0";
  updateInspectTotal();

  new bootstrap.Modal(document.getElementById("inspectModal")).show();
};

window.updateInspectTotal = () => {
  const damageFine = parseInt(document.getElementById("inspectCondition").value, 10) || 0;
  document.getElementById("inspectTotalFine").textContent = `₹${activeInspectLateFine + damageFine}`;
};

window.confirmReturnVerification = async () => {
  const copyId = document.getElementById("inspectBookId").value;
  const copy = allCopies.find(c => c.id === copyId);
  if (!copy || !isPendingReturn(copy) || !canInspectReturn(copy)) {
    alert("This return is no longer pending or you are not authorized to verify it.");
    await initializeAndLoadBooks();
    return;
  }

  const damageFine = parseInt(document.getElementById("inspectCondition").value, 10) || 0;
  const totalFine = activeInspectLateFine + damageFine;

  try {
    await updateDoc(doc(db, "books", copyId), {
      status: "Available",
      borrowerEmail: "",
      lastBorrowerEmail: copy.borrowerEmail || copy.lastBorrowerEmail || "",
      dueDate: 0,
      lastFinedUser: totalFine > 0 ? copy.borrowerEmail : "",
      finesAccrued: totalFine,
      finePaid: false,
      finePaidAt: 0,
      finePaidBy: ""
    });

    bootstrap.Modal.getInstance(document.getElementById("inspectModal"))?.hide();
    alert(totalFine > 0 ? `Book restocked. Fine of ₹${totalFine} recorded for ${copy.borrowerEmail}.` : "Book verified intact and restocked!");
    await initializeAndLoadBooks();
  } catch (err) {
    console.error("Could not verify book return:", err);
    alert(`Could not verify and restock the book: ${err.message}`);
  }
};

// Save Community Donated / Exchange Book
window.saveBook = async (e) => {
  e.preventDefault();
  if (!currentUser) return alert("Please login first.");
  if (isLibrarian()) return alert("Librarians can inspect and manage books but cannot submit donation requests.");

  try {
    await addDoc(collection(db, "donationRequests"), {
      title: document.getElementById("bookTitle").value.trim(),
      author: document.getElementById("bookAuthor").value.trim(),
      category: document.getElementById("bookCategory").value,
      condition: document.getElementById("bookCondition").value,
      contact: document.getElementById("bookLocation").value.trim(),
      donorEmail: currentUser.email,
      status: "Pending",
      createdAt: serverTimestamp()
    });

    document.getElementById("donateForm").reset();
    bootstrap.Modal.getInstance(document.getElementById("donateModal")).hide();
    alert("Donation request submitted. The librarian will contact you.");
    await initializeAndLoadBooks();
  } catch (err) {
    console.error("Could not submit donation request:", err);
    alert(`Could not submit the donation request: ${err.message}`);
  }
};

window.saveReadingGoals = () => {
  if (!currentUser) return;
  const goalKey = `libraryGoals:${normalizeEmail(currentUser.email)}`;
  let existing = {};
  try {
    existing = JSON.parse(localStorage.getItem(goalKey) || "{}");
  } catch (error) {
    existing = {};
  }
  const goals = {
    ...existing,
    books: Math.max(1, Number(document.getElementById("goalBooks").value) || 1),
    pagesCompleted: Math.max(0, Number(document.getElementById("goalPages").value) || 0),
    hoursCompleted: Math.max(0, Number(document.getElementById("goalHours").value) || 0),
    pages: existing.pages || 800,
    hours: existing.hours || 20
  };
  localStorage.setItem(goalKey, JSON.stringify(goals));
  renderAccountSections();
};

window.browseRecommendation = (button) => {
  const categoryFilter = document.getElementById("categoryFilter");
  const searchInput = document.getElementById("searchInput");
  const category = button.dataset.category || "ALL";
  categoryFilter.value = Array.from(categoryFilter.options).some(option => option.value === category)
    ? category
    : "ALL";
  searchInput.value = button.dataset.title || "";
  window.setWorkspaceView("catalog");
  window.renderCatalog();
};

function renderAccountSections() {
  if (!currentUser) return;

  if (!isLibrarian()) {
    const borrowed = allCopies.filter(copy =>
      normalizeEmail(copy.borrowerEmail) === normalizeEmail(currentUser.email) && copy.status !== "Available"
    );
    const unpaidRecordedFines = allCopies.filter(copy =>
      normalizeEmail(copy.lastFinedUser) === normalizeEmail(currentUser.email)
      && Number(copy.finesAccrued || 0) > 0
      && !copy.finePaid
    );

    let liveFine = 0;
    borrowed.forEach(copy => { if (!copy.finePaid) liveFine += Math.max(0, calculateLateFine(copy.dueDate) - Number(copy.paidLateFineAmount || 0)); });
    const recordedFine = unpaidRecordedFines.reduce((sum, copy) => sum + Number(copy.finesAccrued || 0), 0);
    const totalUnpaid = liveFine + recordedFine;
    const donatedBooks = allCopies.filter(copy =>
      copy.section === "Donated" && normalizeEmail(copy.ownerEmail) === normalizeEmail(currentUser.email)
    );

    const borrowedHTML = borrowed.length
      ? borrowed.map(copy => {
          const dueText = copy.dueDate ? new Date(copy.dueDate).toLocaleDateString() : "Not available";
          const overdueFine = copy.finePaid ? 0 : Math.max(0, calculateLateFine(copy.dueDate) - Number(copy.paidLateFineAmount || 0));
          const returnAction = copy.status === "Pending Return"
            ? `<button class="btn btn-secondary btn-sm w-100" disabled>Return request sent</button>`
            : `<button class="btn btn-outline-primary btn-sm w-100" onclick="requestReturn('${copy.id}')">Request Return</button>`;
          return `<div class="col-md-6"><div class="border border-2 p-3 bg-white h-100"><strong>${copy.title}</strong><ul class="book-detail-list"><li>Author: ${copy.author}</li><li>Due date: ${dueText}</li><li>Status: ${copy.status}</li><li class="${overdueFine ? 'text-danger fw-bold' : ''}">Unpaid late fine: ₹${overdueFine}</li></ul>${returnAction}</div></div>`;
        }).join("")
      : `<div class="col-12 text-muted">No books currently borrowed or awaiting return.</div>`;

    const donatedHTML = [
      ...donatedBooks.map(copy => `<div class="col-md-6"><div class="border border-2 p-3 bg-white"><strong>${copy.title}</strong><br><small>${copy.author} • ${copy.status}</small></div></div>`),
      ...myDonationRequests.map(request => `<div class="col-md-6"><div class="border border-2 p-3 bg-white"><strong>${request.title}</strong><br><small>${request.author} • Donation request: ${request.status}</small></div></div>`)
    ].join("") || `<div class="col-12 text-muted">No books donated or submitted yet.</div>`;
    const pendingReturns = borrowed.filter(copy => copy.status === "Pending Return").length;

    const categoryScores = {};
    borrowed.forEach(copy => {
      const category = copy.category || "General";
      categoryScores[category] = (categoryScores[category] || 0) + 1;
    });
    const topCategory = Object.entries(categoryScores).sort((a, b) => b[1] - a[1])[0]?.[0];
    const borrowedTitles = new Set(borrowed.map(copy => normalizeEmail(copy.title)));
    const recommendations = topCategory
      ? groupBooksByTitle(allCopies)
          .filter(group => group.category === topCategory)
          .filter(group => group.copies.some(copy => copy.status === "Available"))
          .filter(group => !borrowedTitles.has(normalizeEmail(group.title)))
          .slice(0, 3)
      : [];
    const categoryDemoRecommendations = topCategory
      ? DEMO_RECOMMENDATIONS.filter(book => book.category === topCategory)
      : [];
    const demoRecommendations = categoryDemoRecommendations.length
      ? categoryDemoRecommendations
      : DEMO_RECOMMENDATIONS;
    const recommendationsHTML = recommendations.length
      ? recommendations.map(group => {
          const availableCount = group.copies.filter(copy => copy.status === "Available").length;
          return `
            <div class="col-md-6 col-xl-4">
              <article class="recommendation-card">
                <div class="recommendation-cover recommendation-cover--catalog">
                  ${group.cover ? `<img src="${escapeHtml(group.cover)}" alt="Cover of ${escapeHtml(group.title)}" loading="lazy">` : `<span class="recommendation-fallback-cover" aria-hidden="true">A</span>`}
                  <span class="recommendation-cover-tag">IN THE CATALOG</span>
                </div>
                <div class="recommendation-card-body">
                  <div class="d-flex justify-content-between align-items-center gap-2">
                    <span class="recommendation-category">${escapeHtml(group.category)}</span>
                    <span class="recommendation-availability">${availableCount} available</span>
                  </div>
                  <h5>${escapeHtml(group.title)}</h5>
                  <p class="recommendation-author">by ${escapeHtml(group.author)}</p>
                  <p class="recommendation-reason"><span aria-hidden="true">✦</span> Similar to books you have borrowed</p>
                  <button class="btn btn-indigo btn-sm" data-category="${escapeHtml(group.category)}" data-title="${escapeHtml(group.title)}" onclick="browseRecommendation(this)">Find this book</button>
                </div>
              </article>
            </div>
          `;
        }).join("")
      : demoRecommendations.map(book => `
          <div class="col-md-6 col-xl-4">
            <article class="recommendation-card recommendation-card--demo">
              <div class="recommendation-cover recommendation-demo-cover recommendation-demo-cover--${book.coverStyle}">
                <span class="recommendation-cover-tag">SHOWCASE PICK</span>
                <div class="demo-cover-title">${escapeHtml(book.title)}</div>
                <div class="demo-cover-author">${escapeHtml(book.author)}</div>
                <span class="demo-cover-mark" aria-hidden="true">A</span>
              </div>
              <div class="recommendation-card-body">
                <span class="recommendation-category">${escapeHtml(book.category)}</span>
                <h5>${escapeHtml(book.title)}</h5>
                <p class="recommendation-author">by ${escapeHtml(book.author)}</p>
                <p class="recommendation-description">${escapeHtml(book.description)}</p>
                <p class="recommendation-reason"><span aria-hidden="true">✦</span> ${escapeHtml(book.reason)}</p>
                <button class="btn btn-indigo btn-sm" data-category="${escapeHtml(book.category)}" data-title="" onclick="browseRecommendation(this)">Explore this subject</button>
              </div>
            </article>
          </div>
        `).join("");

    const goalKey = `libraryGoals:${normalizeEmail(currentUser.email)}`;
    let goals = { books: 4, pages: 800, hours: 20 };
    try {
      goals = { ...goals, ...JSON.parse(localStorage.getItem(goalKey) || "{}") };
    } catch (error) {
      console.warn("Could not load study goals:", error);
    }
    const readingStats = {
      books: borrowed.length,
      pages: Math.max(0, Number(goals.pagesCompleted || 0)),
      hours: Math.max(0, Number(goals.hoursCompleted || 0))
    };
    const progress = (completed, target) => target > 0 ? Math.min(100, Math.round((completed / target) * 100)) : 0;

    document.getElementById("studentAccountContent").innerHTML = `
      <div class="col-md-4"><div class="border border-3 p-3 bg-warning h-100"><small class="fw-bold">TOTAL OWED</small><h3 class="fw-bold mb-0">₹${totalUnpaid}</h3></div></div>
      <div class="col-md-4"><div class="border border-3 p-3 bg-white h-100"><small class="fw-bold">PENDING RETURNS</small><h3 class="fw-bold mb-0">${pendingReturns}</h3></div></div>
      <div class="col-md-4"><div class="border border-3 p-3 bg-white h-100"><small class="fw-bold">CURRENT LOANS</small><h3 class="fw-bold mb-0">${borrowed.length}</h3></div></div>
      <div class="col-12"><h6 class="fw-bold mt-2">Borrowed books</h6><div class="row g-2">${borrowedHTML}</div></div>
      <div class="col-12"><h6 class="fw-bold mt-2">Donated books and requests</h6><div class="row g-2">${donatedHTML}</div></div>
      <div class="col-lg-7">
        <h6 class="fw-bold mt-2">Personal reading goals</h6>
        <div class="row g-2">
          <div class="col-md-4">
            <label class="form-label small">Books target</label>
            <input id="goalBooks" type="number" min="1" class="form-control" value="${goals.books}">
            <div class="progress mt-2"><div class="progress-bar" style="width:${progress(readingStats.books, goals.books)}%"></div></div>
            <small>${readingStats.books} / ${goals.books} books</small>
          </div>
          <div class="col-md-4">
            <label class="form-label small">Pages completed</label>
            <input id="goalPages" type="number" min="0" class="form-control" value="${readingStats.pages}">
            <div class="progress mt-2"><div class="progress-bar" style="width:${progress(readingStats.pages, goals.pages)}%"></div></div>
          </div>
          <div class="col-md-4">
            <label class="form-label small">Study hours</label>
            <input id="goalHours" type="number" min="0" class="form-control" value="${readingStats.hours}">
            <div class="progress mt-2"><div class="progress-bar" style="width:${progress(readingStats.hours, goals.hours)}%"></div></div>
          </div>
        </div>
        <button class="btn btn-indigo btn-sm mt-3" onclick="saveReadingGoals()">Save Reading Goals</button>
      </div>
      <div class="col-12">
        <section class="recommendation-panel">
          <div class="recommendation-heading">
            <div>
              <span class="eyebrow">PERSONALIZED DISCOVERY</span>
              <h4 class="mb-1">Recommended for you${topCategory ? ` <span class="recommendation-heading-category">· ${escapeHtml(topCategory)}</span>` : ""}</h4>
              <p class="text-muted mb-0">${recommendations.length
                ? "Available titles selected from a category you enjoy."
                : "A few hand-picked ideas to explore while we learn what you like."}</p>
            </div>
            ${recommendations.length
              ? `<span class="recommendation-source">From your library catalog</span>`
              : `<span class="recommendation-source recommendation-source--demo">Demo showcase picks</span>`}
          </div>
          ${recommendations.length
            ? ""
            : `<p class="recommendation-demo-note"><strong>Showcase data:</strong> These sample titles are for display only and are not represented as available library stock.</p>`}
          <div class="row g-3">${recommendationsHTML}</div>
        </section>
      </div>
    `;
  }

  if (isLibrarian()) {
    renderLibrarianManagementSections();

    const outstanding = new Map();

    allCopies.forEach(copy => {
      if ((copy.status === "Borrowed" || copy.status === "Pending Return") && !copy.finePaid) {
        const email = normalizeEmail(copy.borrowerEmail);
        if (!email) return;
        const overdueFine = Math.max(0, calculateLateFine(copy.dueDate) - Number(copy.paidLateFineAmount || 0));
        if (overdueFine > 0) {
          const entry = outstanding.get(email) || { email: copy.borrowerEmail, amount: 0, copies: [] };
          entry.amount += overdueFine;
          entry.copies.push({ id: copy.id, title: copy.title, source: "overdue" });
          outstanding.set(email, entry);
        }
      }

      if (Number(copy.finesAccrued || 0) > 0 && copy.lastFinedUser && !copy.finePaid) {
        const email = normalizeEmail(copy.lastFinedUser);
        const entry = outstanding.get(email) || { email: copy.lastFinedUser, amount: 0, copies: [] };
        entry.amount += Number(copy.finesAccrued);
        entry.copies.push({ id: copy.id, title: copy.title, source: "recorded" });
        outstanding.set(email, entry);
      }
    });

    const rows = Array.from(outstanding.values()).map(entry => `
      <div class="border border-2 p-3 mb-2 d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div><strong>${entry.email}</strong><br><small>${entry.copies.map(item => item.title).join(", ")}</small></div>
        <div class="fw-bold text-danger">₹${entry.amount}</div>
        <button class="btn btn-success btn-sm" onclick="markFinePaid('${entry.email.replace(/'/g, "\\'")}')">Mark Fine Paid</button>
      </div>
    `).join("");

    document.getElementById("librarianFineContent").innerHTML = rows || `<div class="text-muted">No unpaid fines.</div>`;
  }
}

function renderLibrarianManagementSections() {
  if (!isLibrarian()) return;

  const pendingCopies = allCopies.filter(copy => copy.status === "Pending Return");
  document.getElementById("librarianPendingContent").innerHTML = pendingCopies.length
    ? pendingCopies.map(copy => `
      <div class="border border-2 p-3 mb-2 d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div><strong>${copy.title}</strong><br><small>Student: ${copy.borrowerEmail}</small></div>
        <button class="btn btn-warning btn-sm" onclick="openInspectModal('${copy.id}')">Verify Return & Inspect</button>
      </div>
    `).join("")
    : `<div class="text-muted">No students are waiting to return books.</div>`;

  const requests = donationRequests.filter(request => request.status !== "Reviewed");
  document.getElementById("librarianDonationContent").innerHTML = donationRequestsLoadError
    ? `<div class="text-danger">${donationRequestsLoadError}</div>`
    : requests.length
    ? requests.map(request => `
      <div class="border border-2 p-3 mb-2">
        <div class="d-flex flex-wrap justify-content-between gap-2">
          <div><strong>${request.title}</strong> — ${request.author}<br>
            <small>${request.category} • ${request.condition}</small><br>
            <small>Student: ${request.donorEmail}</small><br>
            <strong>Contact: ${request.contact}</strong>
          </div>
          <button class="btn btn-success btn-sm" onclick="markDonationReviewed('${request.id}')">Mark Reviewed</button>
        </div>
      </div>
    `).join("")
    : `<div class="text-muted">No pending donation requests.</div>`;

  const students = new Map();
  const addStudent = (email) => {
    if (!email) return;
    const normalized = normalizeEmail(email);
    if (!students.has(normalized)) {
      students.set(normalized, { email, borrowed: [], donated: [], fines: [], pendingReturns: 0, totalOwed: 0 });
    }
  };

  allCopies.forEach(copy => {
    [copy.borrowerEmail, copy.lastBorrowerEmail, copy.lastFinedUser, copy.ownerEmail].forEach(addStudent);
  });
  donationRequests.forEach(request => addStudent(request.donorEmail));

  allCopies.forEach(copy => {
    const borrower = normalizeEmail(copy.borrowerEmail || copy.lastBorrowerEmail);
    if (borrower && students.has(borrower)) {
      const student = students.get(borrower);
      student.borrowed.push(`${copy.title} (${copy.status === "Available" ? "Returned" : copy.status})`);
      if (copy.status === "Pending Return") student.pendingReturns += 1;
      if ((copy.status === "Borrowed" || copy.status === "Pending Return") && !copy.finePaid) {
        student.totalOwed += Math.max(0, calculateLateFine(copy.dueDate) - Number(copy.paidLateFineAmount || 0));
      }
    }
    const owner = normalizeEmail(copy.ownerEmail);
    if (owner && students.has(owner) && copy.section === "Donated") {
      students.get(owner).donated.push(`${copy.title} (${copy.status})`);
    }
    const fined = normalizeEmail(copy.lastFinedUser);
    if (fined && students.has(fined)) {
      const student = students.get(fined);
      const fineAmount = Number(copy.finesAccrued || 0);
      student.fines.push(`${copy.title}: ₹${fineAmount}${copy.finePaid ? " - Paid" : " - Unpaid"}`);
      if (!copy.finePaid) student.totalOwed += fineAmount;
    }
  });
  donationRequests.forEach(request => {
    const normalized = normalizeEmail(request.donorEmail);
    if (normalized && students.has(normalized)) {
      students.get(normalized).donated.push(`${request.title} (${request.status})`);
    }
  });

  const renderHistoryList = (items) => {
    const uniqueItems = [...new Set(items)];
    return uniqueItems.length
      ? `<ul class="book-detail-list mb-0">${uniqueItems.map(item => `<li>${item}</li>`).join("")}</ul>`
      : "None";
  };

  document.getElementById("librarianStudentContent").innerHTML = Array.from(students.values())
    .filter(student => !normalizeEmail(student.email).includes("library.com") && !LIBRARIAN_EMAILS.includes(normalizeEmail(student.email)))
    .map(student => `
      <div class="border border-2 p-3 mb-2">
        <div class="d-flex flex-wrap justify-content-between gap-2">
          <strong>${student.email}</strong>
          <span class="fw-bold">Total owed: ₹${student.totalOwed}</span>
          <span>Pending returns: ${student.pendingReturns}</span>
        </div>
        <div class="row g-2 mt-1 small">
          <div class="col-md-4"><strong>Borrowing history:</strong>${renderHistoryList(student.borrowed)}</div>
          <div class="col-md-4"><strong>Donated books:</strong>${renderHistoryList(student.donated)}</div>
          <div class="col-md-4"><strong>Fine history:</strong>${renderHistoryList(student.fines)}</div>
        </div>
      </div>
    `).join("") || `<div class="text-muted">No student activity yet.</div>`;
}

function renderApprovedNotices() {
  const approved = noticeRequests
    .filter(notice => notice.status === "Approved")
    .sort((a, b) => Number(b.approvedAt || b.createdAt?.seconds || 0) - Number(a.approvedAt || a.createdAt?.seconds || 0));

  document.getElementById("approvedNotices").innerHTML = approved.length
    ? approved.map(notice => `
      <div class="col-md-6 col-xl-4">
        <article class="notice-card">
          <div class="d-flex justify-content-between align-items-start gap-2">
            <span class="badge bg-warning text-dark">${notice.category}</span>
            ${notice.eventDate ? `<small class="text-muted">${new Date(notice.eventDate).toLocaleString()}</small>` : ""}
          </div>
          <h5 class="fw-bold mt-3 mb-2">${notice.title}</h5>
          <p class="small mb-2">${notice.description}</p>
          ${notice.venue ? `<div class="small mb-2"><strong>Where:</strong> ${notice.venue}</div>` : ""}
          ${notice.attachment ? `<a class="small" href="${notice.attachment}" target="_blank" rel="noopener">Open attachment</a>` : ""}
          <div class="small text-muted mt-3">Posted by ${notice.authorEmail}</div>
        </article>
      </div>
    `).join("")
    : `<div class="col-12 text-muted">No approved notices yet.</div>`;

  if (isLibrarian()) {
    const pending = noticeRequests.filter(notice => notice.status === "Pending");
    document.getElementById("librarianNoticeContent").innerHTML = pending.length
      ? pending.map(notice => `
        <div class="border border-2 p-3 mb-3">
          <div class="d-flex flex-wrap justify-content-between gap-3">
            <div>
              <span class="badge bg-warning text-dark mb-2">${notice.category}</span>
              <h6 class="fw-bold mb-1">${notice.title}</h6>
              <p class="small mb-2">${notice.description}</p>
              ${notice.eventDate ? `<div class="small"><strong>When:</strong> ${new Date(notice.eventDate).toLocaleString()}</div>` : ""}
              ${notice.venue ? `<div class="small"><strong>Where:</strong> ${notice.venue}</div>` : ""}
              ${notice.attachment ? `<a class="small" href="${notice.attachment}" target="_blank" rel="noopener">Attachment</a>` : ""}
              <div class="small text-muted mt-2">Submitted by ${notice.authorEmail}</div>
            </div>
            <div class="d-flex flex-column gap-2">
              <button class="btn btn-success btn-sm" onclick="reviewNotice('${notice.id}', 'Approved')">Approve</button>
              <button class="btn btn-outline-secondary btn-sm" onclick="reviewNotice('${notice.id}', 'Rejected')">Reject</button>
            </div>
          </div>
        </div>
      `).join("")
      : `<div class="text-muted">No notices are waiting for approval.</div>`;
  }
}

window.submitNoticeRequest = async (event) => {
  event.preventEvent?.();
  event.preventDefault();
  if (!currentUser) return alert("Please login before submitting a notice.");
  if (isLibrarian()) return alert("Librarians publish notices directly through approvals.");

  try {
    await addDoc(collection(db, "noticeRequests"), {
      title: document.getElementById("noticeTitle").value.trim(),
      description: document.getElementById("noticeDescription").value.trim(),
      category: document.getElementById("noticeCategory").value,
      eventDate: document.getElementById("noticeDate").value,
      venue: document.getElementById("noticeVenue").value.trim(),
      attachment: document.getElementById("noticeAttachment").value.trim(),
      authorEmail: currentUser.email,
      status: "Pending",
      createdAt: serverTimestamp()
    });
    document.getElementById("noticeForm").reset();
    bootstrap.Modal.getInstance(document.getElementById("noticeModal"))?.hide();
    alert("Notice submitted. It will appear after librarian approval.");
    await initializeAndLoadBooks();
  } catch (error) {
    console.error("Could not submit notice:", error);
    alert(`Could not submit the notice: ${error.message}`);
  }
};

window.reviewNotice = async (noticeId, status) => {
  if (!isLibrarian()) return alert("Only the librarian can review notices.");
  try {
    await updateDoc(doc(db, "noticeRequests", noticeId), {
      status,
      reviewedBy: currentUser.email,
      reviewedAt: Date.now(),
      approvedAt: status === "Approved" ? Date.now() : 0
    });
    await initializeAndLoadBooks();
  } catch (error) {
    console.error("Could not review notice:", error);
    alert(`Could not review the notice: ${error.message}`);
  }
};

window.markDonationReviewed = async (requestId) => {
  if (!isLibrarian()) return alert("Only the librarian can review donation requests.");
  try {
    await updateDoc(doc(db, "donationRequests", requestId), {
      status: "Reviewed",
      reviewedBy: currentUser.email,
      reviewedAt: Date.now()
    });
    await initializeAndLoadBooks();
  } catch (err) {
    console.error("Could not review donation request:", err);
    alert(`Could not update the donation request: ${err.message}`);
  }
};

// Mark all unpaid fines for a student as paid (Librarian only)
window.markFinePaid = async (email) => {
  if (!isLibrarian()) return alert("Only the librarian can record fine payments.");
  if (!confirm(`Mark all unpaid fines for ${email} as paid?`)) return;

  const matches = allCopies.filter(copy =>
    !copy.finePaid && (
      (normalizeEmail(copy.borrowerEmail) === normalizeEmail(email) && copy.status !== "Available")
      || (normalizeEmail(copy.lastFinedUser) === normalizeEmail(email) && Number(copy.finesAccrued || 0) > 0)
    )
  );

  try {
    for (const copy of matches) {
      const liveFine = (copy.status !== "Available") ? Math.max(0, calculateLateFine(copy.dueDate) - Number(copy.paidLateFineAmount || 0)) : 0;
      if (copy.status !== "Available" && liveFine > 0) {
        await updateDoc(doc(db, "books", copy.id), {
          paidLateFineAmount: liveFine,
          finePaid: true,
          finePaidAt: Date.now(),
          finePaidBy: currentUser.email
        });
      } else if (Number(copy.finesAccrued || 0) > 0) {
        await updateDoc(doc(db, "books", copy.id), {
          finePaid: true,
          finePaidAt: Date.now(),
          finePaidBy: currentUser.email
        });
      }
    }
    await initializeAndLoadBooks();
    alert(`Fine payment recorded for ${email}.`);
  } catch (err) {
    console.error("Could not record fine payment:", err);
    alert(`Could not record the fine payment: ${err.message}`);
  }
};