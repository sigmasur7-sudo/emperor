// يحوّل مرجع الإشعار (الشقة والبند والملاحظة) إلى بيانات نصية يقرأها التطبيق عند الضغط عليه.
// FCM لا يقبل إلا قيم نصية، لذلك كل القيم strings حتى لو كانت فارغة.
export function dataOf(ref = {}) {
  const apt = String(ref.apt || '');
  const [buildingId = '', floorId = ''] = apt.split('-');
  return {
    type: String(ref.type || ''),
    buildingId,
    floorId,
    aptId: apt,
    itemId: String(ref.it || ''),
    noteId: String(ref.sn || ''),
  };
}
