import { useRef, useState } from 'react'
import { ApiError, errorMessage, request } from './api'
type Practice = { id: string; graded_at: string | null; correct_count: number | null; items: {id: string; stem: string; options: Record<string,string>; correct?: boolean; explanation?: string}[] }
export default function SkillPractice({runId, skillId, csrfToken, onDone, onExpired}: {runId: string; skillId: string; csrfToken: string; onDone: () => void; onExpired: () => void}) {
  const [practice,setPractice]=useState<Practice|null>(null), [answers,setAnswers]=useState<Record<string,string>>({}), [busy,setBusy]=useState(false), [error,setError]=useState('')
  const key=useRef(crypto.randomUUID())
  async function act(submit=false) {
    if(busy) return
    setBusy(true);setError('')
    try {
      const value=await request<Practice>(submit && practice ? `/course-runs/${runId}/skill-practices/${practice.id}/submit` : `/course-runs/${runId}/skills/${skillId}/practice`,{method:'POST',csrfToken,body:submit ? {answers} : {request_key:key.current}})
      setPractice(value)
      if(value.graded_at) onDone()
    }catch(e){setError(errorMessage(e));if(e instanceof ApiError && e.status===401)onExpired()}
    finally{setBusy(false)}
  }
  return <div className="skill-practice">
    {!practice && <button className="button button-secondary" disabled={busy} onClick={()=>void act()}>Quiz ngắn · 3 câu</button>}
    {error && <p role="alert">{error}</p>}
    {practice && <form onSubmit={e=>{e.preventDefault();void act(true)}}>
      <p>Ba câu luyện kỹ năng; kết quả không thay điểm quiz chính thức của chủ đề. Câu trả lời đang chọn chỉ được giữ trên màn hình này.</p>
      {practice.items.map((q,i)=><fieldset key={q.id} disabled={busy||!!practice.graded_at}><legend>{i+1}. {q.stem}</legend>
        {Object.entries(q.options).map(([option,text])=><label key={option} style={{display:'flex',alignItems:'baseline',gap:8}}><input style={{width:'auto'}} type="radio" name={practice.id+q.id} required checked={answers[q.id]===option} onChange={()=>setAnswers(old=>({...old,[q.id]:option}))}/>{option}. {text}</label>)}
        {practice.graded_at && <p>{q.correct?'Đúng':'Cần ôn thêm'} · {q.explanation}</p>}
      </fieldset>)}
      {practice.graded_at ? <p role="status">Đúng {practice.correct_count}/3 câu. Tiến bộ kỹ năng sẽ cập nhật theo các câu hỏi khác nhau đã được chấm.</p> : <button className="button button-primary" disabled={busy}>Nộp bài luyện tập</button>}
    </form>}
  </div>
}
