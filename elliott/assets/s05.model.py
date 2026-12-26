# Extra crowd LODs from the brand soldier (assets/soldier.glb): M = 620 tris (3..14 m), F = 84 tris (dots on the horizon). -> assets/s05.glb
import bpy, os
D = os.path.dirname(os.path.abspath(__file__)); bpy.ops.wm.read_factory_settings(use_empty=True); C = bpy.context
bpy.ops.import_scene.gltf(filepath=os.path.join(D, 'soldier.glb')); src = {o.name: o for o in bpy.data.objects if o.type == 'MESH'}; print(list(src))
def lod(frm, name, tris):
    s = src[frm]; c = s.copy(); c.data = s.data.copy(); c.name = name; c.data.name = name; C.collection.objects.link(c); C.view_layer.objects.active = c
    bpy.ops.object.select_all(action='DESELECT'); c.select_set(True); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=.0005); bpy.ops.object.mode_set(mode='OBJECT')
    try: bpy.ops.mesh.customdata_custom_splitnormals_clear()
    except Exception as e: print(e)
    m = c.modifiers.new('m', 'DECIMATE'); m.ratio = min(1, tris / len(c.data.polygons)); bpy.ops.object.modifier_apply(modifier='m')
    for f in c.data.polygons: f.use_smooth = True
    return c
L = [lod('S0', 'M', 620), lod('S0', 'F', 84)]
bpy.ops.object.select_all(action='DESELECT'); [q.select_set(True) for q in L]
f = os.path.join(D, 's05.glb'); bpy.ops.export_scene.gltf(filepath=f, export_format='GLB', use_selection=True, export_materials='NONE', export_texcoords=False)
print([(q.name, len(q.data.polygons), [round(x, 3) for x in q.dimensions]) for q in L], os.path.getsize(f))
