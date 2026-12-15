// @ts-nocheck
"use client";
import {
  Tooltip as RTooltip, ResponsiveContainer,
  XAxis, YAxis, CartesianGrid,
  LineChart, Line, ReferenceLine,
} from "recharts";
import { useState } from "react";
import PollCharts from "./PollCharts";

const T = {
  bg:"#f5f6fa", surface:"#ffffff", accent:"#4f63d2",
  text:"#1a1f36", muted:"#8892b0", border:"#e2e8f0",
  pph:"#e84a4a", pmi:"#2b6cb0",
};

const APPROVAL = [
  {q:"08Q1",lb:"'08①",mb:52},{q:"08Q2",lb:"'08②",mb:24},{q:"08Q3",lb:"'08③",mb:26},{q:"08Q4",lb:"'08④",mb:29},
  {q:"09Q1",lb:"'09①",mb:35},{q:"09Q2",lb:"'09②",mb:40},{q:"09Q3",lb:"'09③",mb:48},{q:"09Q4",lb:"'09④",mb:47},
  {q:"10Q1",lb:"'10①",mb:49},{q:"10Q2",lb:"'10②",mb:44},{q:"10Q3",lb:"'10③",mb:46},{q:"10Q4",lb:"'10④",mb:47},
  {q:"11Q1",lb:"'11①",mb:45},{q:"11Q2",lb:"'11②",mb:38},{q:"11Q3",lb:"'11③",mb:33},{q:"11Q4",lb:"'11④",mb:30},
  {q:"12Q1",lb:"'12①",mb:27},{q:"12Q2",lb:"'12②",mb:24},{q:"12Q3",lb:"'12③",mb:21},{q:"12Q4",lb:"'12④",mb:24},
  {q:"13Q1",lb:"'13①",pk:56},{q:"13Q2",lb:"'13②",pk:61},{q:"13Q3",lb:"'13③",pk:67},{q:"13Q4",lb:"'13④",pk:55},
  {q:"14Q1",lb:"'14①",pk:57},{q:"14Q2",lb:"'14②",pk:43},{q:"14Q3",lb:"'14③",pk:47},{q:"14Q4",lb:"'14④",pk:46},
  {q:"15Q1",lb:"'15①",pk:31},{q:"15Q2",lb:"'15②",pk:33},{q:"15Q3",lb:"'15③",pk:42},{q:"15Q4",lb:"'15④",pk:45},
  {q:"16Q1",lb:"'16①",pk:40},{q:"16Q2",lb:"'16②",pk:31},{q:"16Q3",lb:"'16③",pk:35},{q:"16Q4",lb:"'16④",pk:7},
  {q:"17Q2",lb:"'17②",mn:84},{q:"17Q3",lb:"'17③",mn:77},{q:"17Q4",lb:"'17④",mn:72},
  {q:"18Q1",lb:"'18①",mn:70},{q:"18Q2",lb:"'18②",mn:72},{q:"18Q3",lb:"'18③",mn:59},{q:"18Q4",lb:"'18④",mn:52},
  {q:"19Q1",lb:"'19①",mn:47},{q:"19Q2",lb:"'19②",mn:46},{q:"19Q3",lb:"'19③",mn:47},{q:"19Q4",lb:"'19④",mn:44},
  {q:"20Q1",lb:"'20①",mn:51},{q:"20Q2",lb:"'20②",mn:57},{q:"20Q3",lb:"'20③",mn:50},{q:"20Q4",lb:"'20④",mn:43},
  {q:"21Q1",lb:"'21①",mn:37},{q:"21Q2",lb:"'21②",mn:34},{q:"21Q3",lb:"'21③",mn:36},{q:"21Q4",lb:"'21④",mn:38},
  {q:"22Q1",lb:"'22①",mn:38},
  {q:"22Q2",lb:"'22②",ys:45},{q:"22Q3",lb:"'22③",ys:28},{q:"22Q4",lb:"'22④",ys:32},
  {q:"23Q1",lb:"'23①",ys:35},{q:"23Q2",lb:"'23②",ys:33},{q:"23Q3",lb:"'23③",ys:33},{q:"23Q4",lb:"'23④",ys:34},
  {q:"24Q1",lb:"'24①",ys:38},{q:"24Q2",lb:"'24②",ys:24},{q:"24Q3",lb:"'24③",ys:24},{q:"24Q4",lb:"'24④",ys:20},
  {q:"25Q2",lb:"'25②",lj:58},{q:"25Q3",lb:"'25③",lj:63},{q:"25Q4",lb:"'25④",lj:65},{q:"26Q1",lb:"'26①",lj:63},
  {q:"26Q2",lb:"'26②",lj_b:55,lj_o:60,lj_w:48},{q:"26Q3",lb:"'26③",lj_b:52,lj_o:57,lj_w:44},
  {q:"26Q4",lb:"'26④",lj_b:50,lj_o:55,lj_w:41},{q:"27Q1",lb:"'27①",lj_b:48,lj_o:53,lj_w:39},
  {q:"27Q2",lb:"'27②",lj_b:46,lj_o:51,lj_w:37},{q:"27Q3",lb:"'27③",lj_b:44,lj_o:49,lj_w:35},
  {q:"27Q4",lb:"'27④",lj_b:42,lj_o:47,lj_w:33},{q:"28Q1",lb:"'28①",lj_b:39,lj_o:45,lj_w:30},
  {q:"28Q2",lb:"'28②",lj_b:37,lj_o:43,lj_w:28},
];
const APPROVAL_HIST = APPROVAL.filter(function(r){return r.lj==null&&r.lj_b==null;});
const APPROVAL_LJ = APPROVAL.filter(function(r){return r.lj!=null||r.lj_b!=null;}).map(function(r){
  return r.q==="26Q1"?Object.assign({},r,{lj_b:r.lj,lj_o:r.lj,lj_w:r.lj}):r;
});
const PC = {mb:"#e84a4a",pk:"#8b5cf6",mn:"#2b6cb0",ys:"#f97316",lj:"#059669"};
const PL = {mb:"이명박",pk:"박근혜",mn:"문재인",ys:"윤석열",lj:"이재명(실측)"};

const SUB_TABS = [{k:"analysis",label:"📊 전체 분석"},{k:"export",label:"✂ 임의 추출"}];

export default function AshTab(){
  const [sub,setSub]=useState("analysis");
  return(
    <div style={{background:T.bg,minHeight:"100vh",fontFamily:"'Apple SD Gothic Neo','Pretendard',sans-serif",color:T.text,width:"calc(100vw - 40px)",marginLeft:"calc(50% - 50vw + 20px)"}}>
      <div style={{padding:"24px 32px",display:"flex",flexDirection:"column",gap:24}}>
        <div style={{display:"flex",gap:8,borderBottom:"1px solid "+T.border}}>
          {SUB_TABS.map(function(t){
            const on=sub===t.k;
            return <button key={t.k} onClick={function(){setSub(t.k);}} style={{
              padding:"10px 20px",border:"none",background:"none",cursor:"pointer",fontSize:14,
              fontWeight:on?700:500,color:on?T.accent:T.muted,
              borderBottom:"3px solid "+(on?T.accent:"transparent"),marginBottom:-1,
            }}>{t.label}</button>;
          })}
        </div>

        {sub==="analysis" && <>
        <div style={{background:T.surface,borderRadius:16,padding:"24px 16px 20px",border:"1px solid "+T.border}}>
          <div style={{paddingLeft:16,marginBottom:16}}>
            <span style={{fontSize:16,fontWeight:700}}>📡 역대 대통령 지지율 (2008~2024)</span>
          </div>
          <ResponsiveContainer width="100%" height={360}>
            <LineChart data={APPROVAL_HIST} margin={{top:8,right:20,left:-10,bottom:8}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9"/>
              <XAxis dataKey="lb" tick={{fontSize:9,fill:T.muted}} interval={3}/>
              <YAxis domain={[0,90]} tickFormatter={function(v){return v+"%";}} tick={{fontSize:11,fill:T.muted}}/>
              <RTooltip content={function(p){
                if(!p.active||!p.payload||!p.payload.length) return null;
                const d=p.payload[0].payload;
                return <div style={{background:"#fff",border:"1px solid #e2e8f0",borderRadius:8,padding:"8px 12px",fontSize:12}}>
                  <b>{d.lb}</b>
                  {p.payload.filter(function(x){return x.value!=null;}).map(function(x,i){
                    return <div key={i} style={{color:PC[x.dataKey]||"#888"}}>{PL[x.dataKey]||x.dataKey}: <b>{x.value}%</b></div>;
                  })}
                </div>;
              }}/>
              <ReferenceLine y={50} stroke="#e2e8f0" strokeDasharray="4 3"/>
              <ReferenceLine y={30} stroke="#fecaca" strokeDasharray="3 2"/>
              {["mb","pk","mn","ys"].map(function(k){
                return <Line key={k} type="monotone" dataKey={k} stroke={PC[k]} strokeWidth={2.5} dot={false} connectNulls={false}/>;
              })}
            </LineChart>
          </ResponsiveContainer>
          <div style={{display:"flex",gap:16,paddingLeft:16,flexWrap:"wrap",marginTop:6}}>
            {["mb","pk","mn","ys"].map(function(k){
              return <div key={k} style={{display:"flex",alignItems:"center",gap:5,fontSize:12}}>
                <div style={{width:20,height:3,background:PC[k],borderRadius:2}}/><span style={{color:PC[k],fontWeight:600}}>{PL[k]}</span>
              </div>;
            })}
          </div>
        </div>

        <PollCharts view="analysis" />
        </>}

        {sub==="export" && <>
          <div style={{fontSize:12,color:T.muted,lineHeight:1.6}}>
            기간·조사기관·정당을 골라 그래프를 PNG로 내려받을 수 있습니다. 아직 반영되지 않은 최신 발표 수치는 '최신 수치 직접 입력'으로 추가할 수 있습니다(내 브라우저에만 저장).
          </div>
          <PollCharts view="export" />
        </>}
      </div>
    </div>
  );
}
