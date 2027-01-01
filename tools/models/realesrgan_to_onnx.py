import zipfile,pickle,sys,numpy as np,onnx
from onnx import helper as h, numpy_helper as nh, TensorProto as T
z=zipfile.ZipFile(sys.argv[1]); root=z.namelist()[0].split('/')[0]
class St: 
    def __init__(s,n): s.n=n
def rebuild(st,off,size,stride,*a):
    d=np.frombuffer(z.read(f'{root}/data/{st.n}'),dtype='<f4'); n=int(np.prod(size)); return d[off:off+n].reshape(size).copy()
class U(pickle.Unpickler):
    def find_class(s,m,n):
        if (m,n)==('collections','OrderedDict'):
            from collections import OrderedDict; return OrderedDict
        if (m,n)==('torch._utils','_rebuild_tensor_v2'): return rebuild
        if (m,n)==('torch','FloatStorage'): return 'float'
        raise Exception((m,n))
    def persistent_load(s,p): return St(p[2])
d=U(z.open(f'{root}/data.pkl')).load(); p=d.get('params',d.get('params_ema'))
ks=sorted({int(k.split('.')[1]) for k in p}); print(len(ks),[ (k,v.shape) for k,v in list(p.items())[:5]])
nodes=[];init=[];cur='image'
for i in ks:
    w=p[f'body.{i}.weight']; out=f't{i}'
    if w.ndim==4:
        init+= [nh.from_array(w,f'w{i}'),nh.from_array(p[f'body.{i}.bias'],f'b{i}')]
        nodes.append(h.make_node('Conv',[cur,f'w{i}',f'b{i}'],[out],kernel_shape=[3,3],pads=[1,1,1,1]))
    else:
        init.append(nh.from_array(w.reshape(-1,1,1),f'w{i}')); nodes.append(h.make_node('PRelu',[cur,f'w{i}'],[out]))
    cur=out
# PixelShuffle as DepthToSpace CRD, plus the input enlarged by repeating pixels.
nodes.append(h.make_node('DepthToSpace',[cur],['shuf'],blocksize=4,mode='CRD'))
init+=[nh.from_array(np.array([],dtype='f4'),'roi'),nh.from_array(np.array([1,1,4,4],dtype='f4'),'sc')]
nodes.append(h.make_node('Resize',['image','roi','sc'],['near'],mode='nearest',coordinate_transformation_mode='asymmetric',nearest_mode='floor'))
nodes.append(h.make_node('Add',['shuf','near'],['upscaled']))
g=h.make_graph(nodes,'realesr_general_x4v3',[h.make_tensor_value_info('image',T.FLOAT,[1,3,192,192])],[h.make_tensor_value_info('upscaled',T.FLOAT,[1,3,768,768])],init)
m=h.make_model(g,opset_imports=[h.make_opsetid('',11)],producer_name='aura'); m.ir_version=6
onnx.checker.check_model(m); onnx.save(m,sys.argv[2])
u=onnx.load(sys.argv[3]); print(u.ir_version,u.opset_import,[ (i.name,[d.dim_value or d.dim_param for d in i.type.tensor_type.shape.dim]) for i in list(u.graph.input)[:1]+list(u.graph.output)])
