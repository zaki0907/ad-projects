// Retired endpoint kept so old clients get a clear answer instead of touching data.
export default function handler(req,res){res.setHeader('Cache-Control','no-store');return res.status(410).json({error:'舊版儲存已停用，請重新整理至新版工作室'});}
