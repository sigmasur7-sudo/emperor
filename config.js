// ===== إعدادات EMPEROR =====
// 1) الصق هنا إعدادات Firebase من: Project settings → Your apps → Web app → SDK setup and configuration
// 2) اكتب إيميل المهندس (بأحرف صغيرة). كل إيميل بهذه القائمة ياخذ صلاحيات المهندس/الأدمن.
//    ولازم تكون نفس الإيميلات المكتوبة بملف firestore.rules

export const firebaseConfig = {
  apiKey: "AIzaSyCWO_I-7fUpypKWahxWwbTfZGlvMPbgHUY",
  authDomain: "emperor-72de6.firebaseapp.com",
  projectId: "emperor-72de6",
  storageBucket: "emperor-72de6.firebasestorage.app",
  messagingSenderId: "271870279904",
  appId: "1:271870279904:web:2e6186807e53e03fb55085"
};

export const ENGINEER_EMAILS = ["sigmasur7@gmail.com", "wissamabdnwry@gmail.com"];

// مفتاح الويب لإشعارات الدفع (عام، مو سر)
export const VAPID_KEY = "BD_t1ji_IDIH3B3pEQ4nw-GEOiGK63tNaRyMB1DzPjXIeOSXlSMPqa5kWYo2akLTQpYhYa1yt5MaeGt65OrSYDg";

// عنوان Worker لملفات الصور (R2). الوصول يتم بالتوكن والصلاحيات، والعنوان نفسه ليس سراً.
export const WORKER_URL = "https://emperor-files.albaqir35.workers.dev";
