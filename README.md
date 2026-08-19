# Adivina-la-canci-n
Const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const QRCode = require("qrcode");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const rooms = new Map();

app.use(express.static("public"));
app.get("/api/room/:code", (req,res)=>{
  const room=rooms.get(req.params.code.toUpperCase());
  if(!room) return res.status(404).json({error:"Sala no encontrada"});
  res.json({code:req.params.code.toUpperCase(), teams:room.teams.map(t=>({id:t.id,name:t.name,color:t.color,points:t.points}))});
});
app.get("/api/qr/:code", async (req,res)=>{
  const base=process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`;
  const url=`${base}/?room=${encodeURIComponent(req.params.code.toUpperCase())}`;
  res.type("png").send(await QRCode.toBuffer(url,{width:700,margin:2}));
});

const colors=["#e53935","#1e88e5","#43a047","#fb8c00","#8e24aa","#00acc1","#6d4c41","#546e7a","#d81b60","#3949ab","#7cb342","#f4511e"];
const clean=s=>String(s||"").trim().slice(0,24);
function code(){let c; do c=Math.random().toString(36).slice(2,6).toUpperCase();while(rooms.has(c));return c}
function state(r){return {code:r.code,round:r.round,locked:r.locked,selected:r.selected,timer:r.timer,teams:r.teams,hostId:r.hostId}}

io.on("connection",socket=>{
  socket.on("createRoom",({count=8}={})=>{
    count=Math.max(2,Math.min(12,Number(count)||8));
    const c=code();
    const r={code:c,round:1,locked:false,selected:null,timer:30,hostId:socket.id,
      teams:Array.from({length:count},(_,i)=>({id:i,name:`Equipo ${i+1}`,points:0,color:colors[i]}))};
    rooms.set(c,r); socket.join(c); socket.room=c; socket.role="host"; socket.emit("roomCreated",state(r)); io.to(c).emit("state",state(r));
  });
  socket.on("joinRoom",({code:c,teamId}={})=>{
    c=String(c||"").toUpperCase(); const r=rooms.get(c);
    if(!r)return socket.emit("errorMsg","No existe esa sala.");
    const t=r.teams.find(x=>x.id===Number(teamId)); if(!t)return socket.emit("errorMsg","Equipo no vÃ¡lido.");
    socket.join(c);socket.room=c;socket.role="player";socket.teamId=t.id;socket.emit("joined",state(r));io.to(c).emit("state",state(r));
  });
  socket.on("claim",()=>{
    const r=rooms.get(socket.room); if(!r||socket.role!=="player"||r.locked)return;
    r.locked=true;r.selected=socket.teamId;r.timer=30;io.to(socket.room).emit("state",state(r));
  });
  socket.on("newRound",()=>{
    const r=rooms.get(socket.room);if(!r||socket.id!==r.hostId)return;
    r.round++;r.locked=false;r.selected=null;r.timer=30;io.to(socket.room).emit("state",state(r));
  });
  socket.on("answer",({correct}={})=>{
    const r=rooms.get(socket.room);if(!r||socket.id!==r.hostId||r.selected===null)return;
    if(correct){const t=r.teams.find(x=>x.id===r.selected);if(t)t.points++}
    r.locked=Boolean(correct); if(!correct){r.locked=true}
    io.to(socket.room).emit("answerResult",{correct,selected:r.selected});io.to(socket.room).emit("state",state(r));
  });
  socket.on("unlock",()=>{
    const r=rooms.get(socket.room);if(!r||socket.id!==r.hostId)return;
    r.locked=false;r.selected=null;r.timer=30;io.to(socket.room).emit("state",state(r));
  });
  socket.on("rename",({teamId,name}={})=>{
    const r=rooms.get(socket.room);if(!r||socket.id!==r.hostId)return;
    const t=r.teams.find(x=>x.id===Number(teamId));if(t)t.name=clean(name);
    io.to(socket.room).emit("state",state(r));
  });
  socket.on("disconnect",()=>{});
});

server.listen(PORT,()=>console.log(`Adivina la canciÃ³n online en http://localhost:${PORT}`));
