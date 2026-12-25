var App = {
    UUID: function() {
       var d = new Date().getTime();

    var d2 = (
        typeof performance !== 'undefined' &&
        performance.now &&
        (performance.now() * 1000)
    ) || 0;

    var uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(
        /[xy]/g,
        function(c) {

            var r = Math.random() * 16;

            if (d > 0) {
                r = (d + r) % 16 | 0;
                d = Math.floor(d / 16);
            } else {
                r = (d2 + r) % 16 | 0;
                d2 = Math.floor(d2 / 16);
            }

            return (
                c === 'x'
                    ? r
                    : (r & 0x3 | 0x8)
            ).toString(16);
        }
    );

    // Ký tự đầu tiên luôn là a-z
    var firstChar = String.fromCharCode(
        97 + Math.floor(Math.random() * 26)
    );

    uuid = firstChar + uuid.substring(1);

    return uuid;
    },
    escapeHtml: function(text) {
        const div = document.createElement('div');
        div.textContent = text ?? '';
        return div.innerHTML;
    },
    postAjax: function(url, data = {}, callbacks = {}) {

        if (typeof callbacks.beforeSend === 'function') {
            callbacks.beforeSend();
        }

        return axios.post(url, data, {
                headers: {
                    'X-Requested-With': 'XMLHttpRequest',
                    'Accept': 'application/json',
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            })
            .then(function(response) {

                if (typeof callbacks.success === 'function') {
                    callbacks.success(response.data, response);
                }

                return response;

            })
            .catch(function(error) {

                if (typeof callbacks.error === 'function') {
                    callbacks.error(error);
                }

                throw error;

            })
            .finally(function() {

                if (typeof callbacks.complete === 'function') {
                    callbacks.complete();
                }

            });
    },
    clearByPid: function(pid) {
        const element = document.querySelector(
            `#listitem [data-pid="${CSS.escape(pid)}"]`
        );
        if (element) {
            element.remove();
        }
    },
    
    changePassworsStatus: function(pid, action) {
        const password = document.getElementById(pid);

        if (!password) {
            return;
        }

        // Xóa class trạng thái cũ
        password.classList.remove(
            'kt-badge-success',
            'kt-badge-destructive'
        );

        // Xóa icon cũ nếu có
        const oldIcon = password.querySelector('i');

        if (oldIcon) {
            oldIcon.remove();
        }

        if (action === 'yes') {

            password.classList.add('kt-badge-success');

            password.insertAdjacentHTML(
                'beforeend',
                '<i class="ki-filled ki-check-circle text-base text-green-500"></i>'
            );

        } else if (action === 'no') {

            password.classList.add('kt-badge-destructive');

            password.insertAdjacentHTML(
                'beforeend',
                '<i class="ki-filled ki-cross text-base text-destructive-500"></i>'
            );
        }
    },
    change2FAStatus: function(pid, action) {
        let twofa = document.getElementById(pid);
        if (!twofa) {
            return;
        }

        // Xóa class trạng thái cũ
        twofa.classList.remove(
            'kt-badge-success',
            'kt-badge-destructive'
        );

        // Xóa icon cũ nếu có
        const oldIcon = twofa.querySelector('i');

        if (oldIcon) {
            oldIcon.remove();
        }

        if (action === 'yes') {
            twofa.classList.add('kt-badge-success');
            twofa.insertAdjacentHTML(
                'beforeend',
                '<i class="ki-filled ki-check-circle text-base text-green-500"></i>'
            );

        } else if (action === 'no') {

            twofa.classList.add('kt-badge-destructive');

            twofa.insertAdjacentHTML(
                'beforeend',
                '<i class="ki-filled ki-cross text-base text-destructive-500"></i>'
            );
        }
    },
    updateClientStatus: function(clientId, isOnline){
        const container = document.querySelector(`[id="${clientId}"]`);
        if (container) {
            const online = container.querySelector('.online');

            if (online) {
                if (isOnline) {
                    online.classList.remove('hidden');
                } else {

                    online.classList.add('hidden');
                }
            } else {
                console.warn('Không tìm thấy class .online hoặc .offline trong container.');
            }
        } else {
            console.warn(`Chưa tìm thấy phần tử DOM có ID: ${clientId}`);
        }
    },
    setStateView: function(url, clientId, state_view, x_socket_secret, callbacks = {}){
        if (typeof callbacks.beforeSend === 'function') {
            callbacks.beforeSend();
        }
        var jdata = {clientId: clientId, event: 'flow:state', data: { view: state_view }};   
        return axios.post(url, jdata, x_socket_secret, {
            headers: {
                'X-Socket-Secret': x_socket_secret
            }
        })
        .then(function(response) {
            if (typeof callbacks.success === 'function') {
                callbacks.success(response.data, response);
            }
            return response;
        }).catch(function(error) {
            if (typeof callbacks.error === 'function') {
                callbacks.error(error);
            }
            throw error;
        }).finally(function() {
            if (typeof callbacks.complete === 'function') {
                callbacks.complete();
            }
        });
    },
    getMetaContent: function(property){
        const meta = document.querySelector(`meta[property="${property}"]`);
        return meta ? meta.getAttribute('content') : null;
    },
    removeById: function(id){
        const element = document.getElementById(id);
        if (element) {
            element.remove();
        }
    },
    getValueById: function(id){
        const element = document.getElementById(id);
        if (element) {
            return element.value;
        }
        return '';
    },
    updateRowStatus: function(id, status){
        const row = document.getElementById(id);

        if (!row) {
            console.warn('Không tìm thấy row:', id);
            return false;
        }

        // Cập nhật data-status
        row.dataset.status = status;

        // Tìm ô .status
        const statusElement = row.querySelector('.status');

        if (!statusElement) {
            console.warn('Không tìm thấy .status trong row:', id);
            return false;
        }
        let _class = '';
        if(status == 'TIMEOUT'){
            cla_classss = 'kt-badge-destructive';
        }else if(status == 'RUNNING'){
            _class = 'kt-badge-primary';
        }else if(status == 'DONE'){
            _class = 'kt-badge-success';
        }
        statusElement.innerHTML = `<span class="kt-badge ${_class} kt-badge-outline rounded-[30px]"><span class="kt-badge-dot size-1.5"></span> ${status}</span>`;
        return true;
    },
};