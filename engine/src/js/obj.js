/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-20 by Meteor Shower Simulator. Expose the viewer's
// properties, data sources, observer snapshots and catalog queries.
Module.afterInit(function() {
  const call = Module.cwrap('obj_call_json_str', 'number', ['number', 'string', 'string']);
  const info = Module.cwrap('obj_get_info_json', 'number', ['number', 'number', 'string']);
  const child = Module.cwrap('module_get_child', 'number', ['number', 'string']);
  const moduleById = Module.cwrap('core_get_module', 'number', ['string']);
  const search = Module.cwrap('core_search', 'number', ['string']);

  // Native enumeration is synchronous. Collect handles first so wrapping a
  // child or invoking a filter can safely start another enumeration.
  let results;
  function collect(enumerate) {
    const previous = results;
    results = [];
    try {
      enumerate();
      return results;
    } finally {
      results = previous;
    }
  }
  const attribute = Module.addFunction((name, property) => {
    results.push([Module.UTF8ToString(name), property]);
  }, 'viii');
  const childId = Module.addFunction(id => {
    if (id) results.push(Module.UTF8ToString(id));
  }, 'vi');
  const handle = Module.addFunction((user, ptr) => {
    results.push(ptr);
    return 0;
  }, 'iii');

  function wrap(ptr) {
    return ptr ? new SkyObject(ptr) : null;
  }

  function decode(ptr) {
    if (!ptr) return undefined;
    const text = Module.UTF8ToString(ptr);
    Module._free(ptr);
    if (!text) return null;
    const result = JSON.parse(text);
    if (!result?.swe_) return result;
    return result.type === 'obj' ? wrap(Number(result.v)) : result.v;
  }

  const listeners = [];
  class SkyObject {
    constructor(ptr) {
      this.v = ptr;
      const attributes = collect(() => Module._obj_foreach_attr(ptr, 0, attribute));
      for (const [name, property] of attributes) {
        if (property) {
          Object.defineProperty(this, name, {
            enumerable: true,
            get: () => this._call(name),
            set: value => this._call(name, value),
          });
        } else {
          this[name] = value => this._call(name, value);
        }
      }
      for (const id of collect(() => Module._obj_foreach_child(ptr, childId))) {
        Object.defineProperty(this, id, {
          enumerable: true,
          get: () => wrap(child(ptr, id)),
        });
      }
    }

    _call(name, value) {
      return decode(call(this.v, name, value == null ? 0 : JSON.stringify(value)));
    }

    getInfo(name, observer = Module.observer) {
      Module._observer_update(observer.v, true);
      return decode(info(this.v, observer.v, name));
    }

    change(name, callback) {
      if (!listeners.length) {
        Module._module_add_global_listener(Module.addFunction((ptr, attr) => {
          const key = Module.UTF8ToString(attr);
          for (const entry of listeners) {
            if (entry.object.v === ptr && entry.name === key)
              entry.callback(entry.object, key);
          }
        }, 'vii'));
      }
      listeners.push({ object: this, name, callback });
    }

    // Children are borrowed. Search results, clones and returned list
    // members each own one reference which the caller must destroy.
    listObjs(observer, maxMag, filter) {
      const handles = collect(() =>
        Module._module_list_objs2(this.v, observer.v, maxMag, 0, handle));
      const objects = handles.map(wrap).filter(filter);
      for (const object of objects) Module._obj_retain(object.v);
      return objects;
    }

    clone() {
      return wrap(Module._obj_clone(this.v));
    }

    destroy() {
      Module._obj_release(this.v);
    }
  }

  Module.getModule = name => wrap(moduleById(name));
  Module.getObj = name => wrap(search(name));
});
