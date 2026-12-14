import secrets
from uuid import uuid4
from sqlalchemy import text

API = '/api/v1/admin/'
ORIGIN = {'Origin': 'http://localhost:5173'}


def test_admin_permissions_and_actions(client, seeded, database, monkeypatch):
    from app.bootstrap_admin import main
    password = secrets.token_urlsafe(20)
    monkeypatch.setenv('BOOTSTRAP_ADMIN_EMAIL','admin@example.com')
    monkeypatch.setenv('BOOTSTRAP_ADMIN_PASSWORD',password)
    main()
    assert client.get(API+'overview').status_code == 401
    def login(role, pw):
        client.cookies.clear()
        res = client.post('/api/v1/auth/login',headers=ORIGIN,json={'email':role+'@example.com','password':pw})
        assert res.status_code == 200
        return {**ORIGIN,'X-CSRF-Token':res.json()['csrf_token']}
    for role in ['teacher','student']:
        headers=login(role,seeded[role])
        assert client.get(API+'users').status_code==403
        assert client.post(API+'users',headers=headers,json={}).status_code==403
    headers=login('admin',password)
    assert client.get('/api/v1/courses').status_code==403
    assert client.get('/api/v1/me/profile').json()['role']=='admin'
    data={}
    for page in 'overview users courses classes categories rag forecast audit'.split():
        res=client.get(API+page)
        assert res.status_code==200,res.text
        assert 'password_hash' not in res.text and 'csrf_token' not in res.text
        data[page]=res.json()['items']
    def act(section,key,action):
        return client.post(API+section+'/'+str(key)+'/actions',headers=headers,json={'action':action,'reason':'Kiểm thử'})
    admin=next(u for u in data['users'] if u['role']=='admin')
    assert act('users',admin['id'],'lock').status_code==403
    body=dict(role='teacher',email='another@example.com',password=secrets.token_urlsafe(18),display_name='New teacher')
    assert client.post(API+'users',headers=ORIGIN,json=body).status_code==403
    assert client.post(API+'users',headers=headers,json={**body,'role':'admin'}).status_code==422
    assert client.post(API+'users',headers=headers,json=body).status_code==200
    teacher=next(u for u in client.get(API+'users').json()['items'] if u['email']==body['email'])
    course=data['courses'][0]['id']
    assert client.put(API+'courses/'+course+'/owner',headers=headers,json={'teacher_id':teacher['id'],'reason':'Kiểm thử'}).status_code==200
    student=next(u for u in data['users'] if u['role']=='student')
    assert act('users',student['id'],'lock').status_code==200
    with database.connect() as conn:
        assert not conn.scalar(text('select count(*) from auth_sessions where user_id=:id and revoked_at is null'),{'id':student['id']})
    assert act('users',student['id'],'unlock').status_code==200
    run=data['classes'][0]['id']
    assert act('classes',run,'pause').status_code==200
    assert act('classes',run,'resume').status_code==200
    code=uuid4().hex
    assert client.post(API+'categories',headers=headers,json=dict(code=code,name='Test',order_index=3)).status_code==200
    assert act('categories',code,'hide').status_code==200
    assert act('categories',code,'restore').status_code==200
    audit=client.get(API+'audit')
    assert len(audit.json()['items'])>=10 and body['password'] not in audit.text
