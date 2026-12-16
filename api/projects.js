// Retired endpoint kept so old clients get a clear answer instead of touching data.
export default function handler(req,res){res.setHeader('Cache-Control','no-store');return res.status(410).json({error:'請使用新版工作室'});}
